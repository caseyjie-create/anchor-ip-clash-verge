use crate::utils::dirs;
use chrono::{DateTime, NaiveDate, Utc};
use clash_verge_logging::{Type, logging};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const EMBEDDED_RESOURCES_JSON: &str = include_str!("../../../docs/resources.sample.json");
const CACHE_TTL_SECS: i64 = 10 * 60;
const FETCH_TIMEOUT: Duration = Duration::from_secs(8);
static REFRESH_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

const REMOTE_RESOURCE_URLS: &[&str] =
    &["https://raw.githubusercontent.com/caseyjie-create/anchor-ip-clash-verge/main/docs/resources.sample.json"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceCampaign {
    pub id: String,
    pub badge: String,
    pub title: String,
    pub desc: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coupon: Option<String>,
    pub expires_at: String,
    pub cta_text: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceProvider {
    pub id: String,
    pub name: String,
    pub position_tag: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub payments: Vec<String>,
    #[serde(default = "default_tag_style")]
    pub tag_style: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub promo_badge: Option<String>,
    pub price: String,
    pub summary: String,
    #[serde(default)]
    pub highlights: Vec<String>,
    pub cta_text: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceCategory {
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub providers: Vec<ResourceProvider>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Announcement {
    pub id: String,
    pub kind: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceCatalog {
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catalog_revision: Option<u32>,
    #[serde(default)]
    pub disclosure: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub campaign: Option<ResourceCampaign>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub announcement: Option<Announcement>,
    pub categories: Vec<ResourceCategory>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ResourceSource {
    Remote,
    Cache,
    Embedded,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceCatalogResponse {
    pub source: ResourceSource,
    pub fetched_at: Option<String>,
    pub campaign_active: bool,
    pub catalog: ResourceCatalog,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedResources {
    etag: Option<String>,
    fetched_at: DateTime<Utc>,
    catalog: ResourceCatalog,
}

fn default_tag_style() -> String {
    "primary".to_owned()
}

pub fn embedded_catalog() -> ResourceCatalog {
    serde_json::from_str(EMBEDDED_RESOURCES_JSON).unwrap_or_else(|_| ResourceCatalog {
        version: "0.0.0".to_owned(),
        catalog_revision: None,
        disclosure: String::new(),
        campaign: None,
        announcement: None,
        categories: Vec::new(),
    })
}

/// Checks whether a campaign is still active at `now`. Supports RFC3339 or `YYYY-MM-DD`.
#[must_use]
pub fn is_campaign_active(campaign: &ResourceCampaign, now: DateTime<Utc>) -> bool {
    let raw = campaign.expires_at.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(raw) {
        return dt.with_timezone(&Utc) > now;
    }
    if let Ok(date) = NaiveDate::parse_from_str(raw, "%Y-%m-%d")
        && let Some(end_of_day) = date.and_hms_opt(23, 59, 59)
    {
        return end_of_day.and_utc() > now;
    }
    false
}

fn promotes_airport(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "机场",
        "airport",
        "wgetcloud",
        "tag-internet",
        "tag internet",
        "tagss.pro",
    ]
    .iter()
    .any(|marker| lower.contains(marker))
}

fn sanitize_catalog_for_time(mut catalog: ResourceCatalog, now: DateTime<Utc>) -> (ResourceCatalog, bool) {
    // Older D1 seeds contain only five providers. A revisioned publication is authoritative.
    if catalog.catalog_revision.unwrap_or_default() < 2 {
        for mut base in embedded_catalog().categories {
            base.providers.retain_mut(|provider| {
                if let Some(current) = catalog
                    .categories
                    .iter_mut()
                    .flat_map(|c| &mut c.providers)
                    .find(|current| current.id == provider.id)
                {
                    if current.tags.is_empty() {
                        current.tags.clone_from(&provider.tags);
                    }
                    if current.payments.is_empty() {
                        current.payments.clone_from(&provider.payments);
                    }
                    false
                } else {
                    true
                }
            });
            if let Some(category) = catalog.categories.iter_mut().find(|category| category.id == base.id) {
                category.providers.extend(base.providers);
            } else if !base.providers.is_empty() {
                catalog.categories.push(base);
            }
        }
    }
    catalog.categories.retain_mut(|category| {
        if promotes_airport(&category.id) || promotes_airport(&category.title) || promotes_airport(&category.subtitle) {
            return false;
        }
        category.providers.retain(|provider| {
            ![
                &provider.id,
                &provider.name,
                &provider.url,
                &provider.cta_text,
                &provider.summary,
                &provider.position_tag,
                &provider.price,
            ]
            .into_iter()
            .chain(provider.promo_badge.iter())
            .chain(&provider.highlights)
            .chain(&provider.tags)
            .chain(&provider.payments)
            .any(|field| promotes_airport(field))
        });
        true
    });
    if promotes_airport(&catalog.disclosure) {
        catalog.disclosure.clear();
    }
    catalog.announcement = catalog.announcement.filter(|notice| {
        !notice.id.trim().is_empty()
            && matches!(notice.kind.as_str(), "notice" | "version")
            && !notice.message.trim().is_empty()
            && !promotes_airport(&notice.message)
            && notice.message.chars().count() <= 180
            && notice
                .expires_at
                .as_ref()
                .is_none_or(|expiry| DateTime::parse_from_rfc3339(expiry).is_ok_and(|dt| dt > now))
    });
    catalog.campaign = catalog.campaign.filter(|campaign| {
        is_campaign_active(campaign, now)
            && ![
                &campaign.id,
                &campaign.title,
                &campaign.desc,
                &campaign.badge,
                &campaign.cta_text,
                &campaign.url,
            ]
            .into_iter()
            .chain(campaign.coupon.iter())
            .any(|field| promotes_airport(field))
    });
    let active = catalog.campaign.is_some();
    (catalog, active)
}

async fn read_cache() -> Option<CachedResources> {
    let path = dirs::resources_cache_path().ok()?;
    let raw = tokio::fs::read_to_string(&path).await.ok()?;
    serde_json::from_str(&raw).ok()
}

async fn write_cache(entry: &CachedResources) {
    let Ok(path) = dirs::resources_cache_path() else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    if let Ok(json) = serde_json::to_string_pretty(entry)
        && let Err(err) = tokio::fs::write(&path, json).await
    {
        logging!(warn, Type::File, "failed to persist resources cache: {err}");
    }
}

enum FetchOutcome {
    Updated {
        catalog: Box<ResourceCatalog>,
        etag: Option<String>,
    },
    NotModified,
}

async fn fetch_remote_catalog(etag: Option<&str>) -> Option<FetchOutcome> {
    let client = reqwest::Client::builder()
        .timeout(FETCH_TIMEOUT)
        .user_agent(concat!("AnchorIP/", env!("CARGO_PKG_VERSION")))
        .build()
        .ok()?;

    let custom_url = std::env::var("ANCHOR_IP_RESOURCES_URL").ok();
    let api_url = crate::core::telemetry::control_plane_base_url().map(|base| format!("{base}/api/v1/resources.json"));
    let urls: Vec<(&str, bool)> = custom_url
        .as_deref()
        .map(|u| (u, true))
        .into_iter()
        .chain(api_url.as_deref().map(|u| (u, true)))
        .chain(REMOTE_RESOURCE_URLS.iter().copied().map(|u| (u, false)))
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
                match resp.json::<ResourceCatalog>().await {
                    Ok(catalog) if !catalog.categories.is_empty() => {
                        return Some(FetchOutcome::Updated {
                            catalog: Box::new(catalog),
                            etag: new_etag,
                        });
                    }
                    Ok(_) => {
                        logging!(warn, Type::Network, "remote resources.json had empty categories");
                    }
                    Err(err) => {
                        logging!(warn, Type::Network, "failed to parse remote resources.json: {err}");
                    }
                }
            }
            Ok(resp) => {
                logging!(
                    debug,
                    Type::Network,
                    "remote resources.json returned HTTP {}",
                    resp.status()
                );
            }
            Err(err) => {
                logging!(debug, Type::Network, "remote resources.json fetch failed: {err}");
            }
        }
    }

    None
}

pub async fn get_resource_catalog(force_refresh: bool) -> ResourceCatalogResponse {
    let _guard = REFRESH_LOCK.lock().await;
    let now = Utc::now();
    let cached = read_cache().await;

    if !force_refresh
        && let Some(ref entry) = cached
        && (now - entry.fetched_at).num_seconds() < CACHE_TTL_SECS
    {
        let (catalog, campaign_active) = sanitize_catalog_for_time(entry.catalog.clone(), now);
        return ResourceCatalogResponse {
            source: ResourceSource::Cache,
            fetched_at: Some(entry.fetched_at.to_rfc3339()),
            campaign_active,
            catalog,
        };
    }

    let etag = cached.as_ref().and_then(|c| c.etag.as_deref());
    match fetch_remote_catalog(etag).await {
        Some(FetchOutcome::Updated { catalog, etag }) => {
            let catalog = *catalog;
            let entry = CachedResources {
                etag,
                fetched_at: now,
                catalog: catalog.clone(),
            };
            write_cache(&entry).await;
            let (catalog, campaign_active) = sanitize_catalog_for_time(catalog, now);
            ResourceCatalogResponse {
                source: ResourceSource::Remote,
                fetched_at: Some(now.to_rfc3339()),
                campaign_active,
                catalog,
            }
        }
        Some(FetchOutcome::NotModified) => {
            if let Some(mut entry) = cached {
                if (now - entry.fetched_at).num_seconds() >= CACHE_TTL_SECS {
                    entry.fetched_at = now;
                    write_cache(&entry).await;
                }
                let (catalog, campaign_active) = sanitize_catalog_for_time(entry.catalog, now);
                return ResourceCatalogResponse {
                    source: ResourceSource::Remote,
                    fetched_at: Some(entry.fetched_at.to_rfc3339()),
                    campaign_active,
                    catalog,
                };
            }
            let (catalog, campaign_active) = sanitize_catalog_for_time(embedded_catalog(), now);
            ResourceCatalogResponse {
                source: ResourceSource::Embedded,
                fetched_at: None,
                campaign_active,
                catalog,
            }
        }
        None => {
            if let Some(entry) = cached {
                let (catalog, campaign_active) = sanitize_catalog_for_time(entry.catalog, now);
                return ResourceCatalogResponse {
                    source: ResourceSource::Cache,
                    fetched_at: Some(entry.fetched_at.to_rfc3339()),
                    campaign_active,
                    catalog,
                };
            }
            let (catalog, campaign_active) = sanitize_catalog_for_time(embedded_catalog(), now);
            ResourceCatalogResponse {
                source: ResourceSource::Embedded,
                fetched_at: None,
                campaign_active,
                catalog,
            }
        }
    }
}

/// Conditional background check using `If-None-Match`. Returns `true` only when
/// remote catalog content or ETag actually changed and local cache was refreshed.
pub async fn sync_if_changed() -> bool {
    let _guard = REFRESH_LOCK.lock().await;
    let now = Utc::now();
    let cached = read_cache().await;
    let etag = cached.as_ref().and_then(|c| c.etag.as_deref());

    match fetch_remote_catalog(etag).await {
        Some(FetchOutcome::Updated { catalog, etag }) => {
            let catalog = *catalog;
            let changed = cached
                .as_ref()
                .is_none_or(|prev| prev.catalog != catalog || prev.etag != etag);
            let entry = CachedResources {
                etag,
                fetched_at: now,
                catalog,
            };
            write_cache(&entry).await;
            changed
        }
        Some(FetchOutcome::NotModified) => {
            if let Some(mut entry) = cached {
                entry.fetched_at = now;
                write_cache(&entry).await;
            }
            false
        }
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_catalog_contains_only_supported_categories() {
        let catalog = embedded_catalog();
        assert!(!catalog.version.is_empty());
        let ids: Vec<&str> = catalog.categories.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, vec!["residential", "vps", "fingerprint"]);
        assert!(catalog.categories[2].providers.iter().any(|p| p.id == "adspower"));
    }

    #[test]
    fn cached_and_published_catalogs_cannot_restore_airport_promotions() {
        let base = embedded_catalog();
        let mut old = base.clone();
        let mut removed = old.categories[0].clone();
        removed.id = "airport".into();
        old.categories.push(removed);
        let mut moved = old.categories[0].providers[0].clone();
        moved.id = "tag-internet".into();
        old.categories[0].providers.push(moved);
        for revision in [None, Some(2)] {
            old.catalog_revision = revision;
            let (clean, _) = sanitize_catalog_for_time(old.clone(), Utc::now());
            assert_eq!(clean.categories, base.categories);
        }
    }

    #[test]
    fn legacy_seed_keeps_promotions_and_new_publications_can_remove_providers() {
        let mut old = embedded_catalog();
        old.catalog_revision = None;
        old.categories[0].providers.retain(|p| p.id == "cliproxy");
        let provider = &mut old.categories[0].providers[0];
        provider.url = "https://example.org/promo".into();
        provider.tags.clear();
        let (mut merged, _) = sanitize_catalog_for_time(old, Utc::now());
        let providers = &mut merged.categories[0].providers;
        assert_eq!(providers.len(), embedded_catalog().categories[0].providers.len());
        assert_eq!(providers[0].url, "https://example.org/promo");
        assert!(!providers[0].tags.is_empty());
        providers.truncate(1);
        merged.catalog_revision = Some(2);
        assert_eq!(
            sanitize_catalog_for_time(merged, Utc::now()).0.categories[0]
                .providers
                .len(),
            1
        );
    }

    #[test]
    fn announcements_expire_even_when_the_catalog_is_cached() {
        let mut catalog = embedded_catalog();
        catalog.announcement = Some(Announcement {
            id: "maintenance".into(),
            kind: "notice".into(),
            message: "Scheduled maintenance".into(),
            expires_at: Some("2026-12-17T10:00:00+08:00".into()),
        });
        let before = "2026-12-17T01:59:59Z".parse().unwrap();
        let end = "2026-12-17T02:00:00Z".parse().unwrap();
        assert!(
            sanitize_catalog_for_time(catalog.clone(), before)
                .0
                .announcement
                .is_some()
        );
        assert!(sanitize_catalog_for_time(catalog, end).0.announcement.is_none());
    }

    #[test]
    fn expired_campaign_is_hidden_automatically() {
        let mut catalog = embedded_catalog();
        if let Some(ref mut campaign) = catalog.campaign {
            campaign.expires_at = "2020-01-01T00:00:00Z".to_owned();
        }
        let (sanitized, active) = sanitize_catalog_for_time(catalog, Utc::now());
        assert!(!active);
        assert!(sanitized.campaign.is_none());
    }

    #[test]
    fn future_date_only_campaign_remains_active_unless_retired() {
        let mut catalog = embedded_catalog();
        let mut campaign = ResourceCampaign {
            id: "future".to_owned(),
            badge: "hot".to_owned(),
            title: "title".to_owned(),
            desc: "desc".to_owned(),
            coupon: None,
            expires_at: "2099-12-31".to_owned(),
            cta_text: "go".to_owned(),
            url: "https://example.com".to_owned(),
        };
        catalog.campaign = Some(campaign.clone());
        assert!(sanitize_catalog_for_time(catalog.clone(), Utc::now()).1);
        campaign.title = "WgetCloud".into();
        catalog.campaign = Some(campaign);
        let (clean, active) = sanitize_catalog_for_time(catalog, Utc::now());
        assert!(!active);
        assert!(clean.campaign.is_none());
    }
}
