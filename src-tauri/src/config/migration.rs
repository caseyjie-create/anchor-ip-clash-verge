use super::{
    Config, IProfiles, PrfItem, PrfOption, fetch_subscription,
    prfitem::{
        build_merge_profile, build_script_profile, finish_remote_profile, fix_dirty_url, from_groups, from_proxies,
        from_rules, remember_route,
    },
    profiles::{PROFILE_WRITE_LOCK, append_item, cleanup_profile_files, save_profiles},
};
use anyhow::{Context as _, Result, bail};
use futures::{StreamExt as _, stream};
use std::collections::HashSet;
use tauri::Url;

#[derive(Default, serde::Serialize, specta::Type)]
pub struct MigrationReport {
    pub imported: u32,
    pub duplicates: u32,
    pub failed: u32,
    pub issues: Vec<MigrationIssue>,
}

#[derive(serde::Serialize, specta::Type)]
pub struct MigrationIssue {
    pub index: u32,
    pub reason: String,
}

impl MigrationReport {
    fn failure(&mut self, index: u32, reason: impl Into<String>) {
        self.failed += 1;
        self.issues.push(MigrationIssue {
            index,
            reason: reason.into(),
        });
    }
}

async fn read_source() -> Result<Vec<u8>> {
    let root = dirs::data_dir().context("无法定位应用数据目录")?;
    let mut fallback: Option<Vec<u8>> = None;
    for id in [
        "io.github.clash-verge-rev.clash-verge-rev",
        "com.github.zzzgydi.clash-verge",
    ] {
        match tokio::fs::read(root.join(id).join("profiles.yaml")).await {
            Ok(data) => {
                if has_remote_items(&data) {
                    return Ok(data);
                }
                if fallback.is_none() {
                    fallback = Some(data);
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => bail!("无法读取 Clash Verge 的 profiles.yaml，请检查文件权限"),
        }
    }
    fallback.context("未在默认数据目录找到 Clash Verge 的 profiles.yaml")
}

#[derive(serde::Deserialize)]
struct Source {
    current: Option<String>,
    #[serde(default)]
    items: Option<Vec<serde_yaml_ng::Value>>,
}

fn has_remote_items(data: &[u8]) -> bool {
    serde_yaml_ng::from_slice::<Source>(data)
        .ok()
        .and_then(|source| source.items)
        .is_some_and(|items| items.iter().any(|v| v["type"].as_str() == Some("remote")))
}

struct Candidate {
    index: u32,
    url: Url,
    item: PrfItem,
}

fn candidates(data: &[u8], existing: &IProfiles, report: &mut MigrationReport) -> Result<Vec<Candidate>> {
    let source: Source =
        serde_yaml_ng::from_slice(data).map_err(|_| anyhow::anyhow!("Clash Verge 的 profiles.yaml 格式无法识别"))?;
    let mut seen: HashSet<_> = existing
        .items
        .iter()
        .flatten()
        .filter_map(|item| fix_dirty_url(item.url.as_deref()?.trim()).ok())
        .collect();
    let mut entries: Vec<_> = source
        .items
        .unwrap_or_default()
        .into_iter()
        .filter(|v| v["type"].as_str() == Some("remote"))
        .enumerate()
        .collect();
    entries.sort_by_key(|(_, v)| v["uid"].as_str() != source.current.as_deref());
    let mut pending = Vec::new();
    for (position, value) in entries {
        let index = (position + 1) as u32;
        let Some(url) = value["url"]
            .as_str()
            .and_then(|s| fix_dirty_url(s.trim()).ok())
            .filter(|url| matches!(url.scheme(), "https" | "http") && url.has_host())
        else {
            report.failure(index, "订阅地址缺失或格式无效");
            continue;
        };
        if !seen.insert(url.clone()) {
            report.duplicates += 1;
            continue;
        }
        // Read only portable settings. Legacy script and profile references can have incompatible types.
        let opt = &value["option"];
        let flag = |key: &str| opt[key].as_bool().or_else(|| opt[key].as_str()?.parse().ok());
        let number = |key: &str| opt[key].as_u64().or_else(|| opt[key].as_str()?.parse().ok());
        let option = PrfOption {
            user_agent: opt["user_agent"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(Into::into),
            with_proxy: flag("with_proxy"),
            self_proxy: flag("self_proxy"),
            update_interval: number("update_interval"),
            timeout_seconds: number("timeout_seconds").filter(|s| *s > 0).map(|s| s.min(60)),
            allow_auto_update: flag("allow_auto_update"),
            ..Default::default()
        };
        pending.push(Candidate {
            index,
            url,
            item: PrfItem {
                name: value["name"].as_str().map(Into::into),
                desc: value["desc"].as_str().map(Into::into),
                option: Some(option),
                ..Default::default()
            },
        });
    }
    Ok(pending)
}

pub(crate) async fn migrate() -> Result<MigrationReport> {
    migrate_from(&read_source().await?).await
}

pub(crate) async fn migrate_from(data: &[u8]) -> Result<MigrationReport> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _lock = LOCK.lock().await;
    let mut report = MigrationReport::default();
    let pending = candidates(data, &Config::profiles().await.data_arc(), &mut report)?;
    // Download concurrently, but create local companions and select the first profile in source order.
    let mut downloads = stream::iter(pending.into_iter().map(|candidate| async move {
        let result = fetch_subscription(candidate.url.as_str(), candidate.item.option.as_ref(), false).await;
        (candidate.index, candidate.item, result)
    }))
    .buffered(4);
    while let Some((index, mut item, result)) = downloads.next().await {
        let (route, downloaded) = match result {
            Ok(pair) => pair,
            Err(error) => {
                report.failure(index, error.to_string());
                continue;
            }
        };
        let merge = build_merge_profile(None);
        let script = build_script_profile(None);
        let rules = from_rules();
        let proxies = from_proxies();
        let groups = from_groups();
        let options = item.option.get_or_insert_default();
        remember_route(options, route);
        options.merge = merge.uid.clone();
        options.script = script.uid.clone();
        options.rules = rules.uid.clone();
        options.proxies = proxies.uid.clone();
        options.groups = groups.uid.clone();
        let Ok(profile) =
            finish_remote_profile(downloaded, item.name.as_ref(), item.desc.as_ref(), item.option.as_ref()).await
        else {
            report.failure(index, "无法准备本机订阅配置");
            continue;
        };
        let _write = PROFILE_WRITE_LOCK.lock().await;
        let mut files = Vec::new();
        let staged_files = &mut files;
        let committed = Config::profiles()
            .await
            .with_data_modify::<_, _, _, anyhow::Error>(|mut index| async move {
                if index.items.iter().flatten().any(|existing| existing.url == profile.url) {
                    return Ok((index, false));
                }
                for mut entry in [merge, script, rules, proxies, groups, profile] {
                    if let Some(file) = entry.file.clone() {
                        staged_files.push(file);
                    }
                    append_item(&mut index, &mut entry).await?;
                }
                save_profiles(&index).await?;
                Ok((index, true))
            })
            .await;
        match committed {
            Ok(true) => report.imported += 1,
            Ok(false) => report.duplicates += 1,
            Err(_) => {
                cleanup_profile_files(files).await;
                report.failure(index, "保存订阅失败，请检查本机存储空间和写入权限");
            }
        }
    }
    report.issues.sort_by_key(|issue| issue.index);
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migration_filters_source_references_and_duplicates() {
        let source = br#"
current: active
items:
  - {type: local, file: private.yaml}
  - {type: remote, url: 'file:///private.yaml'}
  - {type: remote, url: 'https://example.org'}
  - {type: remote, uid: active, url: 'https://example.org/', file: original.yaml, extra: {total: 0}, option: {script: [old], update_interval: '90', timeout_seconds: 0, user_agent: ' ', danger_accept_invalid_certs: true}}
  - {type: remote, url: 'https://example.org/feed&token=demo'}
  - {type: remote, url: 'https://example.org/feed?token=demo'}
  - {type: remote, url: 'https://existing.example'}
"#;
        let mut existing = IProfiles::default();
        existing.append_item(&PrfItem {
            url: Some("https://existing.example/".into()),
            ..Default::default()
        });
        let mut report = MigrationReport::default();
        let pending = candidates(source, &existing, &mut report).unwrap();
        assert_eq!((pending.len(), report.duplicates, report.failed), (2, 3, 1));
        assert_eq!(pending[0].index, 3);
        assert_eq!(report.issues[0].index, 1);
        let item = &pending[0].item;
        assert!(item.uid.is_none() && item.file.is_none());
        let opt = item.option.as_ref().unwrap();
        assert_eq!(opt.update_interval, Some(90));
        assert!(opt.user_agent.is_none() && opt.timeout_seconds.is_none());
        assert!(opt.script.is_none() && opt.danger_accept_invalid_certs.is_none());
    }
}
