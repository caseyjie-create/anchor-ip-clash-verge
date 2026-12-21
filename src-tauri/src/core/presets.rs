use crate::core::resources::ResourceSource;
use crate::utils::{dirs, help};
use chrono::{DateTime, Utc};
use clash_verge_config_render::{PresetCategory, preset_categories};
use clash_verge_logging::{Type, logging};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const CACHE_TTL_SECS: i64 = 10 * 60;
const FETCH_TIMEOUT: Duration = Duration::from_secs(8);
const REMOTE_PRESET_URLS: &[&str] =
    &["https://raw.githubusercontent.com/caseyjie-create/anchor-ip-clash-verge/main/docs/presets.sample.json"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PresetCatalogPayload {
    pub version: String,
    #[serde(default)]
    pub catalog_revision: Option<u32>,
    pub categories: Vec<PresetCategory>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PresetCatalogResponse {
    pub source: ResourceSource,
    pub version: String,
    pub pending_version: Option<String>,
    pub checked_remote: bool,
    pub fetched_at: Option<String>,
    pub categories: Vec<PresetCategory>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedPresets {
    etag: Option<String>,
    fetched_at: DateTime<Utc>,
    payload: PresetCatalogPayload,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pending: Option<PresetCatalogPayload>,
}

tokio::task_local! {
    static CANDIDATE: Vec<PresetCategory>;
}

fn builtin_payload() -> serde_json::Result<PresetCatalogPayload> {
    serde_json::from_str(include_str!("../../../docs/presets.sample.json"))
}

fn effective_categories(payload: PresetCatalogPayload) -> Vec<PresetCategory> {
    if payload.catalog_revision.unwrap_or_default() >= 2 {
        return payload.categories;
    }
    let mut categories = preset_categories();
    for mut remote in payload.categories {
        remote.items.retain_mut(|item| {
            let Some(base) = categories
                .iter_mut()
                .flat_map(|c| &mut c.items)
                .find(|i| i.id == item.id)
            else {
                return true;
            };
            for domain in &item.domains {
                // The original seed bundled shared identity hosts and unrelated services together.
                if !matches!(
                    (item.id.as_str(), domain.as_str()),
                    ("openai", "auth0.com")
                        | ("tiktok", "byteoversea.com")
                        | ("cursor", "perplexity.ai")
                        | ("reddit", "linkedin.com")
                ) && !base.domains.contains(domain)
                {
                    base.domains.push(domain.clone());
                }
            }
            base.default_checked = item.default_checked;
            false
        });
        if let Some(category) = categories.iter_mut().find(|c| c.id == remote.id) {
            category.items.extend(remote.items);
        } else if !remote.items.is_empty() {
            categories.push(remote);
        }
    }
    categories
}

async fn read_cache() -> Option<CachedPresets> {
    let path = dirs::presets_cache_path().ok()?;
    let raw = tokio::fs::read_to_string(&path).await.ok()?;
    serde_json::from_str(&raw).ok()
}

async fn write_cache(entry: &CachedPresets) -> anyhow::Result<()> {
    let path = dirs::presets_cache_path()?;
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    help::save_yaml_str(&path, &serde_json::to_string(entry)?, None).await
}

enum FetchOutcome {
    Updated {
        payload: Box<PresetCatalogPayload>,
        etag: Option<String>,
    },
    NotModified,
}

async fn fetch_remote_presets(etag: Option<&str>) -> Option<FetchOutcome> {
    let client = reqwest::Client::builder()
        .timeout(FETCH_TIMEOUT)
        .user_agent(concat!("AnchorIP/", env!("CARGO_PKG_VERSION")))
        .build()
        .ok()?;

    let custom_url = std::env::var("ANCHOR_IP_PRESETS_URL").ok();
    let api_url = crate::core::telemetry::control_plane_base_url().map(|base| format!("{base}/api/v1/presets.json"));
    let urls: Vec<(&str, bool)> = custom_url
        .as_deref()
        .map(|u| (u, true))
        .into_iter()
        .chain(api_url.as_deref().map(|u| (u, true)))
        .chain(REMOTE_PRESET_URLS.iter().copied().map(|u| (u, false)))
        .collect();

    for (url, use_etag) in urls {
        let mut req = client.get(url).header(reqwest::header::CACHE_CONTROL, "no-cache");
        if use_etag && let Some(tag) = etag.filter(|t| !t.is_empty()) {
            req = req.header(reqwest::header::IF_NONE_MATCH, tag);
        }

        match req.send().await {
            Ok(resp) if resp.status() == reqwest::StatusCode::NOT_MODIFIED => {
                return Some(FetchOutcome::NotModified);
            }
            Ok(resp) if resp.status().is_success() => {
                let new_etag = resp
                    .headers()
                    .get(reqwest::header::ETAG)
                    .and_then(|v| v.to_str().ok())
                    .map(str::to_owned);
                match resp.json::<PresetCatalogPayload>().await {
                    Ok(payload) if !payload.categories.is_empty() => {
                        return Some(FetchOutcome::Updated {
                            payload: Box::new(payload),
                            etag: new_etag,
                        });
                    }
                    Ok(_) => logging!(warn, Type::Network, "remote presets.json had empty categories"),
                    Err(err) => logging!(warn, Type::Network, "failed to parse remote presets.json: {err}"),
                }
            }
            Ok(resp) => logging!(
                debug,
                Type::Network,
                "remote presets.json returned HTTP {}",
                resp.status()
            ),
            Err(err) => logging!(debug, Type::Network, "remote presets.json fetch failed: {err}"),
        }
    }

    None
}

/// Fast local read for the config render pipeline (never blocks rendering on network I/O).
pub async fn load_cached_or_builtin_presets() -> Vec<PresetCategory> {
    // Only the update attempting to apply a staged catalog may render with it.
    if let Ok(categories) = CANDIDATE.try_with(Clone::clone) {
        return categories;
    }
    if let Some(entry) = read_cache().await
        && !entry.payload.categories.is_empty()
    {
        return effective_categories(entry.payload);
    }
    preset_categories()
}

impl CachedPresets {
    fn stage(&mut self, outcome: FetchOutcome, now: DateTime<Utc>) {
        self.fetched_at = now;
        if let FetchOutcome::Updated { payload, etag } = outcome {
            self.etag = etag;
            self.pending = (*payload != self.payload).then_some(*payload);
        }
    }

    fn response(self, source: ResourceSource, checked_remote: bool) -> PresetCatalogResponse {
        PresetCatalogResponse {
            source,
            version: self.payload.version.clone(),
            pending_version: self.pending.map(|payload| payload.version),
            checked_remote,
            fetched_at: (source != ResourceSource::Embedded).then(|| self.fetched_at.to_rfc3339()),
            categories: effective_categories(self.payload),
        }
    }
}

pub async fn get_preset_catalog(force_refresh: bool) -> anyhow::Result<(PresetCatalogResponse, bool)> {
    static SYNC: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _sync = SYNC.lock().await;
    let now = Utc::now();
    let cached = read_cache().await;
    let mut source = if cached.is_some() {
        ResourceSource::Cache
    } else {
        ResourceSource::Embedded
    };
    if !force_refresh
        && let Some(entry) = &cached
        && (now - entry.fetched_at).num_seconds() < CACHE_TTL_SECS
    {
        return Ok((entry.clone().response(source, false), false));
    }

    let mut entry = match cached {
        Some(entry) => entry,
        None => CachedPresets {
            etag: None,
            payload: builtin_payload()?,
            fetched_at: now,
            pending: None,
        },
    };
    let was_pending = entry.pending.is_some();
    let fetched = fetch_remote_presets(entry.etag.as_deref()).await;
    let checked = fetched.is_some();
    if let Some(outcome) = fetched {
        if matches!(outcome, FetchOutcome::Updated { .. }) {
            source = ResourceSource::Remote;
        }
        entry.stage(outcome, now);
        write_cache(&entry).await?;
    }

    if let Some(candidate) = &entry.pending {
        let _config = crate::config::Config::lock_config_write().await;
        let applied = CANDIDATE
            .scope(
                effective_categories(candidate.clone()),
                super::cloud_sync::reload_fixed_ip_rules_if_active(),
            )
            .await;
        if applied && let Some(payload) = entry.pending.take() {
            entry.payload = payload;
            write_cache(&entry).await?;
        }
        return Ok((entry.response(source, checked), applied));
    }
    Ok((entry.response(source, checked), was_pending))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unchanged_etag_keeps_rejected_catalog_pending() -> serde_json::Result<()> {
        let mut entry = CachedPresets {
            etag: None,
            fetched_at: Utc::now(),
            payload: builtin_payload()?,
            pending: None,
        };
        let original = entry.payload.version.clone();
        let mut next = entry.payload.clone();
        next.version = "pending".into();
        entry.stage(
            FetchOutcome::Updated {
                payload: Box::new(next),
                etag: Some("same".into()),
            },
            Utc::now(),
        );
        let mut saved: CachedPresets = serde_json::from_str(&serde_json::to_string(&entry)?)?;
        saved.stage(FetchOutcome::NotModified, Utc::now());
        let response = saved.response(ResourceSource::Cache, true);
        assert_eq!(response.version, original);
        assert_eq!(response.pending_version.as_deref(), Some("pending"));
        Ok(())
    }

    #[test]
    fn legacy_presets_are_completed_but_published_removals_are_respected() -> serde_json::Result<()> {
        let mut legacy = builtin_payload()?;
        legacy.catalog_revision = None;
        legacy.categories.truncate(1);
        legacy.categories[0].items.truncate(1);
        legacy.categories[0].items[0].domains = vec!["custom.example".into(), "auth0.com".into()];
        let merged = effective_categories(legacy.clone());
        let openai = &merged[0].items[0];
        assert!(openai.domains.iter().any(|d| d == "custom.example"));
        assert!(!openai.domains.iter().any(|d| d == "auth0.com"));
        assert!(
            merged
                .iter()
                .flat_map(|c| &c.items)
                .any(|i| i.id == "telegram" && !i.cidrs.is_empty())
        );
        legacy.catalog_revision = Some(2);
        assert_eq!(effective_categories(legacy).len(), 1);
        Ok(())
    }
}
