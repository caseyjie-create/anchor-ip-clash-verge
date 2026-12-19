use crate::config::Config;
use crate::utils::dirs;
use anyhow::{Context as _, Result};
use clash_verge_logging::{Type, logging};
use serde::Serialize;
use std::time::Duration;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);
const STARTUP_DELAY: Duration = Duration::from_secs(5);
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(24 * 3600);

/// Default production control-plane base URL.
/// Overridable at compile time or runtime via `ANCHOR_IP_API_BASE` (set `none` to disable).
const DEFAULT_API_BASE: &str = "https://api.anchor-ip.cc";
const COMPILED_API_BASE: Option<&str> = option_env!("ANCHOR_IP_API_BASE");

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryStatus {
    pub enabled: bool,
    pub api_configured: bool,
    pub api_base: Option<String>,
    pub install_id_preview: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct HeartbeatRequest<'a> {
    install_id: &'a str,
    app_version: &'a str,
    os: &'a str,
    arch: &'a str,
    channel: &'a str,
    fixed_ip_enabled: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ResourceEventRequest<'a> {
    event_type: &'a str,
    target_id: &'a str,
    category_id: &'a str,
    os: &'a str,
    app_version: &'a str,
}

fn normalize_base_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.starts_with("https://") || trimmed.starts_with("http://") {
        Some(trimmed.to_owned())
    } else {
        None
    }
}

/// Resolves the configured AnchorIP control-plane base URL.
#[must_use]
pub fn control_plane_base_url() -> Option<String> {
    if let Ok(env_val) = std::env::var("ANCHOR_IP_API_BASE") {
        if env_val.trim().eq_ignore_ascii_case("none") {
            return None;
        }
        if let Some(url) = normalize_base_url(&env_val) {
            return Some(url);
        }
    }
    if let Some(compiled) = COMPILED_API_BASE {
        if compiled.trim().eq_ignore_ascii_case("none") {
            return None;
        }
        if let Some(url) = normalize_base_url(compiled) {
            return Some(url);
        }
    }
    normalize_base_url(DEFAULT_API_BASE)
}

fn is_valid_install_id(id: &str) -> bool {
    (8..=64).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn generate_random_uuid_v4() -> Result<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|err| anyhow::anyhow!("failed to generate random install id: {err}"))?;
    // RFC 4122 version 4 & variant 1 bits.
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Ok(format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0],
        bytes[1],
        bytes[2],
        bytes[3],
        bytes[4],
        bytes[5],
        bytes[6],
        bytes[7],
        bytes[8],
        bytes[9],
        bytes[10],
        bytes[11],
        bytes[12],
        bytes[13],
        bytes[14],
        bytes[15]
    ))
}

/// Loads or creates a purely random anonymous UUID v4 stored in app home dir.
/// Never derived from hardware IDs, MAC addresses, or user accounts.
pub async fn get_or_create_install_id() -> Result<String> {
    let path = dirs::install_id_path()?;
    if let Ok(existing) = tokio::fs::read_to_string(&path).await {
        let trimmed = existing.trim();
        if is_valid_install_id(trimmed) {
            return Ok(trimmed.to_owned());
        }
    }

    let fresh = generate_random_uuid_v4()?;
    if let Some(parent) = path.parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }
    tokio::fs::write(&path, &fresh)
        .await
        .with_context(|| format!("failed to write install_id at {}", path.display()))?;
    Ok(fresh)
}

pub async fn is_telemetry_enabled() -> bool {
    Config::verge()
        .await
        .latest_arc()
        .enable_anonymous_telemetry
        .unwrap_or(true)
}

pub async fn get_telemetry_status() -> TelemetryStatus {
    let enabled = is_telemetry_enabled().await;
    let api_base = control_plane_base_url();
    let install_id_preview = get_or_create_install_id()
        .await
        .ok()
        .map(|id| id.chars().take(13).collect::<String>() + "…");
    TelemetryStatus {
        enabled,
        api_configured: api_base.is_some(),
        api_base,
        install_id_preview,
    }
}

pub async fn send_heartbeat_once() {
    if !is_telemetry_enabled().await {
        return;
    }
    let Some(base_url) = control_plane_base_url() else {
        return;
    };
    let Ok(install_id) = get_or_create_install_id().await else {
        return;
    };

    let fixed_ip_enabled = Config::fixed_ip().await.latest_arc().enabled;
    let channel = if cfg!(debug_assertions) { "dev" } else { "stable" };
    let payload = HeartbeatRequest {
        install_id: &install_id,
        app_version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        channel,
        fixed_ip_enabled,
    };

    let Ok(client) = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .user_agent(concat!("AnchorIP/", env!("CARGO_PKG_VERSION")))
        .build()
    else {
        return;
    };

    let endpoint = format!("{base_url}/api/v1/heartbeat");
    match client.post(&endpoint).json(&payload).send().await {
        Ok(resp) if resp.status().is_success() => {
            logging!(debug, Type::Network, "anonymous heartbeat acknowledged");
        }
        Ok(resp) => {
            logging!(
                debug,
                Type::Network,
                "anonymous heartbeat returned HTTP {}",
                resp.status()
            );
        }
        Err(err) => {
            logging!(debug, Type::Network, "anonymous heartbeat skipped: {err}");
        }
    }
}

pub fn start_background_heartbeat() {
    tokio::spawn(async move {
        tokio::time::sleep(STARTUP_DELAY).await;
        send_heartbeat_once().await;

        let mut ticker = tokio::time::interval(HEARTBEAT_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ticker.tick().await;
        loop {
            ticker.tick().await;
            send_heartbeat_once().await;
        }
    });
}

pub fn track_resource_event(event_type: String, target_id: String, category_id: String) {
    let valid_event = matches!(
        event_type.as_str(),
        "provider_click" | "campaign_click" | "coupon_copy"
    );
    if !valid_event || target_id.trim().is_empty() {
        return;
    }

    tokio::spawn(async move {
        if !is_telemetry_enabled().await {
            return;
        }
        let Some(base_url) = control_plane_base_url() else {
            return;
        };
        let Ok(client) = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .user_agent(concat!("AnchorIP/", env!("CARGO_PKG_VERSION")))
            .build()
        else {
            return;
        };

        let payload = ResourceEventRequest {
            event_type: &event_type,
            target_id: target_id.trim(),
            category_id: category_id.trim(),
            os: std::env::consts::OS,
            app_version: env!("CARGO_PKG_VERSION"),
        };

        let endpoint = format!("{base_url}/api/v1/event");
        let _ = client.post(&endpoint).json(&payload).send().await;
    });
}

#[cfg(test)]
mod tests {
    use super::{generate_random_uuid_v4, is_valid_install_id, normalize_base_url};

    #[test]
    fn random_uuid_v4_has_expected_structure() {
        let id = generate_random_uuid_v4().unwrap_or_default();
        assert_eq!(id.len(), 36);
        assert!(is_valid_install_id(&id));
        assert_eq!(id.as_bytes().get(14), Some(&b'4'));
        assert!(matches!(
            id.as_bytes().get(19),
            Some(b'8' | b'9' | b'a' | b'b')
        ));
    }

    #[test]
    fn normalize_base_url_trims_slashes_and_rejects_non_http() {
        assert_eq!(
            normalize_base_url(" https://api.anchor-ip.dev/// "),
            Some("https://api.anchor-ip.dev".to_owned())
        );
        assert_eq!(normalize_base_url("ftp://example.com"), None);
        assert_eq!(normalize_base_url(""), None);
    }
}
