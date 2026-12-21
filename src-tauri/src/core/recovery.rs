use super::fixed_ip_backup;
use crate::{
    config::{self, Config, PrfItem, fixed_ip, migration},
    utils::{dirs, help},
};
use anyhow::{Context as _, Result, ensure};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use clash_verge_config_render::{FixedIpConfig, FixedIpRouteProfile, fixed_ip::FirstHopRegionSelection};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest as _, Sha256};
use std::{
    io::ErrorKind,
    path::{Path, PathBuf},
};
use tokio::fs;

const TRANSFER: &str = "anchorip-transfer-v1";

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryStatus {
    pub read_failed: bool,
    pub using_snapshot: bool,
    pub source_valid: bool,
    pub latest: Option<String>,
    pub previous: Option<String>,
    pub points: Vec<FixedPointSummary>,
    pub subscriptions: Vec<SubscriptionPoint>,
    pub invalid_points: usize,
}

#[derive(Serialize, specta::Type)]
pub struct SubscriptionPoint {
    uid: String,
    name: String,
    version: String,
    saved: Option<u64>,
}

#[derive(Serialize, specta::Type)]
pub struct FixedPointSummary {
    previous: bool,
    saved: Option<u64>,
    lines: usize,
    services: usize,
    bindings: usize,
    changes: Vec<String>,
    entries: Vec<RecoveryEntryChange>,
}

#[derive(Serialize, specta::Type)]
pub struct RecoveryEntryChange {
    line: String,
    current: RecoveryEntry,
    restored: RecoveryEntry,
}

#[derive(Serialize, specta::Type, PartialEq)]
#[serde(tag = "mode", content = "value", rename_all = "camelCase")]
enum RecoveryEntry {
    Absent,
    TwoHop,
    Named(String),
    Regions(Vec<FirstHopRegionSelection>),
}

fn entry_label(name: &str) -> String {
    if name.contains([':', '/', '\\', '@', '?', '='])
        || name.chars().any(char::is_control)
        || name.parse::<std::net::IpAddr>().is_ok()
        || name.split_whitespace().any(|word| word.is_ascii() && word.len() > 32)
    {
        return "名称已隐藏".to_owned();
    }
    name.to_owned()
}

fn entry(
    three_hop: bool,
    target: &str,
    region: Option<&str>,
    pool: Option<&[FirstHopRegionSelection]>,
) -> RecoveryEntry {
    if !three_hop {
        return RecoveryEntry::TwoHop;
    }
    if let Some(pool) = pool {
        return RecoveryEntry::Regions(
            pool.iter()
                .map(|selection| FirstHopRegionSelection {
                    region: selection.region.clone(),
                    nodes: selection.nodes.iter().map(|s| entry_label(s)).collect(),
                })
                .collect(),
        );
    }
    if let Some(region) = region {
        return RecoveryEntry::Regions(vec![FirstHopRegionSelection {
            region: region.to_owned(),
            nodes: vec![],
        }]);
    }
    RecoveryEntry::Named(entry_label(target))
}

fn entry_changes(current: &FixedIpConfig, point: &FixedIpConfig) -> Vec<RecoveryEntryChange> {
    let main = |config: &FixedIpConfig| {
        if config.vps.server.trim().is_empty() && config.residential.server.trim().is_empty() {
            return RecoveryEntry::Absent;
        }
        entry(
            config.use_three_hop,
            &config.first_hop_target,
            config.first_hop_region.as_deref(),
            config.first_hop_pool.as_deref(),
        )
    };
    let mut changes = Vec::new();
    let mut compare = |line: String, current: RecoveryEntry, restored: RecoveryEntry| {
        if current != restored {
            changes.push(RecoveryEntryChange {
                line,
                current,
                restored,
            });
        }
    };
    compare("主专线".to_owned(), main(current), main(point));
    let extra = |line: &FixedIpRouteProfile| {
        entry(
            line.use_three_hop,
            &line.first_hop_target,
            line.first_hop_region.as_deref(),
            line.first_hop_pool.as_deref(),
        )
    };
    let mut restored: std::collections::BTreeMap<_, _> = point.extra_profiles.iter().map(|p| (&p.id, p)).collect();
    for (index, line) in current.extra_profiles.iter().enumerate() {
        let next = restored.remove(&line.id).map_or(RecoveryEntry::Absent, extra);
        let label = format!("附加专线 {} {}", index + 1, entry_label(&line.name));
        compare(label, extra(line), next);
    }
    for (index, line) in restored.into_values().enumerate() {
        let label = format!("恢复的专线 {} {}", index + 1, entry_label(&line.name));
        compare(label, RecoveryEntry::Absent, extra(line));
    }
    changes
}

async fn saved_time(path: &Path) -> Option<u64> {
    let modified = fs::metadata(path).await.ok()?.modified().ok()?;
    Some(modified.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs())
}

fn describe_point(
    previous: bool,
    saved: Option<u64>,
    point: &FixedIpConfig,
    current: &FixedIpConfig,
) -> FixedPointSummary {
    let mut changes = Vec::new();
    if point.enabled != current.enabled {
        changes.push("启用状态".to_owned());
    }
    if point.use_three_hop != current.use_three_hop
        || point.first_hop_target != current.first_hop_target
        || point.first_hop_region != current.first_hop_region
        || point.first_hop_pool != current.first_hop_pool
    {
        changes.push("中转入口".to_owned());
    }
    if point.vps != current.vps || point.residential != current.residential || point.local_port != current.local_port {
        changes.push("跳板、出口或端口".to_owned());
    }
    if point.fail_closed != current.fail_closed || point.backup_profile_id != current.backup_profile_id {
        changes.push("断线保护".to_owned());
    }
    if point.preset_ids != current.preset_ids
        || point.custom_domains != current.custom_domains
        || point.excluded_domains != current.excluded_domains
    {
        changes.push("分流规则".to_owned());
    }
    if point.process_names != current.process_names {
        changes.push("应用绑定".to_owned());
    }
    if point.extra_profiles != current.extra_profiles {
        changes.push("附加专线".to_owned());
    }
    let primary = !point.vps.server.trim().is_empty() || !point.residential.server.trim().is_empty();
    FixedPointSummary {
        previous,
        saved,
        changes,
        entries: entry_changes(current, point),
        lines: usize::from(primary) + point.extra_profiles.len(),
        services: point.preset_ids.len() + point.extra_profiles.iter().map(|p| p.preset_ids.len()).sum::<usize>(),
        bindings: point.process_names.len()
            + point
                .extra_profiles
                .iter()
                .map(|p| p.process_names.len())
                .sum::<usize>(),
    }
}

#[derive(Serialize, Deserialize)]
struct Subscription {
    updated: usize,
    body: String,
}

#[derive(Serialize, Deserialize)]
struct Transfer {
    fixed_ip: FixedIpConfig,
    subscriptions: String,
}

fn root() -> Result<PathBuf> {
    Ok(dirs::app_home_dir()?.join("recovery"))
}

async fn prepare_dir() -> Result<PathBuf> {
    let dir = root()?;
    fs::create_dir_all(&dir).await?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).await?;
    }
    Ok(dir)
}

fn checksum(text: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(text.as_bytes()))
}

async fn write_point(path: &Path, value: &(impl Serialize + Sync)) -> Result<()> {
    let body = serde_json::to_string(value)?;
    let data = format!("{}\n{body}", checksum(&body));
    help::save_yaml_str(path, &data, None).await?;
    ensure!(fs::read(path).await? == data.as_bytes(), "恢复点写入校验失败");
    Ok(())
}

async fn read_point<T: DeserializeOwned>(path: &Path) -> Result<Option<(T, String)>> {
    let data = match fs::read_to_string(path).await {
        Ok(data) => data,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let (digest, body) = data.split_once('\n').context("恢复点不完整")?;
    ensure!(digest == checksum(body), "恢复点校验失败");
    let parsed = serde_json::from_str(body).map_err(|_| anyhow::anyhow!("恢复点内容无法解析"))?;
    Ok(Some((parsed, digest.to_owned())))
}

const fn fixed_name(previous: bool) -> &'static str {
    if previous { "fixed-previous" } else { "fixed-latest" }
}

pub(crate) async fn fixed_snapshot(previous: bool) -> Result<Option<(FixedIpConfig, String)>> {
    let point = read_point(&root()?.join(fixed_name(previous))).await?;
    if let Some((config, _)) = &point {
        fixed_ip::validate_fixed_ip_config(config)?;
    }
    Ok(point)
}

pub(crate) async fn save_fixed_snapshot(config: &FixedIpConfig, previous: bool) -> Result<()> {
    write_point(&prepare_dir().await?.join(fixed_name(previous)), config).await
}

pub(crate) async fn before_change(
    previous: &FixedIpConfig,
    next: &FixedIpConfig,
    recovery: bool,
) -> Result<Option<PendingPoint>> {
    if recovery && (fixed_ip::needs_recovery() || fixed_ip::verify_on_disk(previous).await.is_err()) {
        let source = dirs::fixed_ip_path()?;
        if fs::try_exists(&source).await? {
            let target = prepare_dir().await?.join(format!("unreadable-{}", help::get_uid("f")));
            fs::copy(&source, &target).await?;
            ensure!(
                fs::read(source).await? == fs::read(target).await?,
                "无法保留损坏的原文件"
            );
        }
    } else {
        fixed_ip::verify_on_disk(previous).await?;
        if previous != next && fs::try_exists(dirs::fixed_ip_path()?).await? {
            let point = PendingPoint(prepare_dir().await?.join(fixed_name(true)));
            write_point(&point.0.with_extension("pending"), previous).await?;
            return Ok(Some(point));
        }
    }
    Ok(None)
}

fn subscription_name(item: &PrfItem) -> Result<String> {
    let uid = item.uid.as_deref().context("无法识别订阅")?;
    let url = item.url.as_deref().context("无法识别订阅地址")?;
    let key = checksum(&format!("{uid}\0{url}"));
    Ok(format!("subscription-{key}"))
}

pub(crate) struct PendingPoint(PathBuf);

impl PendingPoint {
    pub(crate) async fn commit(&self) -> Result<()> {
        fs::rename(self.0.with_extension("pending"), &self.0).await?;
        Ok(())
    }
}

impl Drop for PendingPoint {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(self.0.with_extension("pending"));
    }
}

pub(crate) async fn snapshot_subscription(item: &PrfItem, next: &str) -> Result<Option<PendingPoint>> {
    let Some(file) = item.file.as_deref() else {
        return Ok(None);
    };
    ensure!(
        !file.contains(['/', '\\', ':']) && Path::new(file).file_name().is_some(),
        "无效的订阅文件名"
    );
    let path = dirs::app_profiles_dir()?.join(file);
    let body = match fs::read_to_string(path).await {
        Ok(body) => body,
        Err(err) if err.kind() == ErrorKind::NotFound => return Ok(None),
        Err(err) => return Err(err).context("无法读取更新前的订阅"),
    };
    if body == next {
        return Ok(None);
    }
    let snapshot = Subscription {
        updated: item.updated.unwrap_or_default(),
        body,
    };
    let point = PendingPoint(prepare_dir().await?.join(subscription_name(item)?));
    write_point(&point.0.with_extension("pending"), &snapshot).await?;
    Ok(Some(point))
}

pub async fn rollback_subscription(uid: &str, version: &str) -> Result<()> {
    let profiles = Config::profiles().await.data_arc();
    let item = profiles.get_item(uid)?;
    let (point, digest) = read_point::<Subscription>(&root()?.join(subscription_name(item)?))
        .await?
        .context("找不到此订阅的恢复点")?;
    ensure!(version == digest, "恢复点已变化，请重新打开恢复中心");
    config::restore_subscription_body(item, point.body, point.updated).await
}

pub async fn status() -> Result<RecoveryStatus> {
    let _lock = Config::lock_config_write().await;
    let fixed = Config::fixed_ip().await.data_arc();
    let mut result = RecoveryStatus {
        read_failed: fixed_ip::needs_recovery(),
        using_snapshot: fixed_ip::needs_recovery() && fixed.enabled,
        source_valid: fixed_ip::verify_on_disk(&fixed).await.is_ok(),
        latest: None,
        previous: None,
        points: vec![],
        subscriptions: vec![],
        invalid_points: 0,
    };
    for previous in [false, true] {
        match fixed_snapshot(previous).await {
            Ok(Some((point, version))) => {
                let saved = saved_time(&root()?.join(fixed_name(previous))).await;
                result.points.push(describe_point(previous, saved, &point, &fixed));
                if previous {
                    result.previous = Some(version);
                } else {
                    result.latest = Some(version);
                }
            }
            Err(_) => result.invalid_points += 1,
            Ok(None) => {}
        }
    }
    let profiles = Config::profiles().await.data_arc();
    for item in profiles
        .items
        .iter()
        .flatten()
        .filter(|p| p.itype.as_deref() == Some("remote"))
    {
        let Ok(name) = subscription_name(item) else { continue };
        let path = root()?.join(name);
        match read_point::<Subscription>(&path).await {
            Ok(Some((_, version))) => result.subscriptions.push(SubscriptionPoint {
                saved: saved_time(&path).await,
                uid: item.uid.as_deref().unwrap_or_default().to_owned(),
                name: item.name.as_deref().unwrap_or("订阅").to_owned(),
                version,
            }),
            Err(_) => result.invalid_points += 1,
            Ok(None) => {}
        }
    }
    Ok(result)
}

#[cfg(target_os = "windows")]
pub async fn backup_before_update() -> Result<()> {
    let _profile = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        config::profiles::PROFILE_WRITE_LOCK.lock(),
    )
    .await
    .map_err(|_| anyhow::anyhow!("正在更新订阅，请稍后重试"))?;
    let _lock = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        Config::lock_config_write(),
    )
    .await
    .map_err(|_| anyhow::anyhow!("正在保存配置，请稍后重试"))?;
    let fixed = Config::fixed_ip().await.data_arc();
    fixed_ip::verify_on_disk(&fixed).await?;
    if fs::try_exists(dirs::fixed_ip_path()?).await? {
        save_fixed_snapshot(&fixed, false).await?;
    }
    crate::feat::create_local_backup()
        .await
        .context("升级前备份失败，已取消安装")
}

pub async fn export_transfer(passphrase: String) -> Result<String> {
    ensure!(passphrase.chars().count() >= 8, "迁移口令至少 8 个字符");
    let fixed_ip = {
        let _lock = Config::lock_config_write().await;
        let fixed = Config::fixed_ip().await.data_arc();
        fixed_ip::verify_on_disk(&fixed).await?;
        (**fixed).clone()
    };
    let profiles = Config::profiles().await.data_arc();
    let mut remote = (**profiles).clone();
    remote
        .items
        .get_or_insert_default()
        .retain(|p| p.itype.as_deref() == Some("remote"));
    let data = Transfer {
        fixed_ip,
        subscriptions: serde_yaml_ng::to_string(&remote)?,
    };
    tokio::task::spawn_blocking(move || fixed_ip_backup::encrypt(&data, &passphrase, TRANSFER)).await?
}

async fn decrypt_transfer(bundle: String, passphrase: String) -> Result<Transfer> {
    let data: Transfer =
        tokio::task::spawn_blocking(move || fixed_ip_backup::decrypt(&bundle, &passphrase, TRANSFER)).await??;
    fixed_ip::validate_fixed_ip_config(&data.fixed_ip)?;
    Ok(data)
}

pub async fn transfer_config(bundle: String, passphrase: String) -> Result<FixedIpConfig> {
    Ok(decrypt_transfer(bundle, passphrase).await?.fixed_ip)
}

pub async fn transfer_subscriptions(bundle: String, passphrase: String) -> Result<migration::MigrationReport> {
    let data = decrypt_transfer(bundle, passphrase).await?;
    migration::migrate_from(data.subscriptions.as_bytes()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_second_backups_show_rollback_direction_without_proxy_credentials() -> Result<()> {
        let current: FixedIpConfig = serde_json::from_value(serde_json::json!({
            "vps": {"server":"private.example", "password":"secret"},
            "firstHopPool":[{"region":"JP","nodes":[]},{"region":"US","nodes":["US 02"]}],
            "extraProfiles":[{"id":"test","name":"Work","useThreeHop":false}]
        }))?;
        let mut prior = current.clone();
        prior.first_hop_pool = None;
        prior.first_hop_region = Some("KR".into());
        prior.extra_profiles[0].use_three_hop = true;
        prior.extra_profiles[0].first_hop_target = "https://private.example/token".into();
        let latest = describe_point(false, Some(42), &current, &current);
        let previous = describe_point(true, Some(42), &prior, &current);
        assert!(latest.entries.is_empty());
        assert_eq!(previous.saved, latest.saved);
        let value = serde_json::to_value(previous)?;
        assert_eq!(value["entries"][0]["current"]["value"][1]["nodes"][0], "US 02");
        assert_eq!(value["entries"][0]["restored"]["value"][0]["region"], "KR");
        assert_eq!(value["entries"][1]["current"]["mode"], "twoHop");
        assert!(!value.to_string().contains("private.example"));
        assert!(!value.to_string().contains("secret"));
        Ok(())
    }

    #[tokio::test]
    async fn incomplete_update_keeps_previous_point_and_corruption_is_rejected() -> Result<()> {
        let path = std::env::temp_dir().join(help::get_uid("aip-point-"));
        write_point(&path, &"old").await?;
        let pending = PendingPoint(path.clone());
        write_point(&path.with_extension("pending"), &"new").await?;
        drop(pending);
        assert_eq!(read_point::<String>(&path).await?.context("missing")?.0, "old");
        let pending = PendingPoint(path.clone());
        write_point(&path.with_extension("pending"), &"new").await?;
        pending.commit().await?;
        assert_eq!(read_point::<String>(&path).await?.context("missing")?.0, "new");
        let modified = fs::read_to_string(&path).await?.replace("new", "changed");
        fs::write(&path, modified).await?;
        assert!(read_point::<String>(&path).await.is_err());
        fs::remove_file(path).await?;
        Ok(())
    }

    #[tokio::test]
    async fn transfer_is_encrypted_and_distinct_from_legacy_backups() -> Result<()> {
        let package = Transfer {
            fixed_ip: FixedIpConfig::default(),
            subscriptions: "items: [private-link]".into(),
        };
        let bundle = fixed_ip_backup::encrypt(&package, "sample-password", TRANSFER)?;
        assert!(!bundle.contains("private-link"));
        assert!(fixed_ip_backup::import_encrypted_bundle(&bundle, "sample-password").is_err());
        let copy = decrypt_transfer(bundle, "sample-password".into()).await?;
        assert_eq!(copy.subscriptions, package.subscriptions);
        Ok(())
    }
}
