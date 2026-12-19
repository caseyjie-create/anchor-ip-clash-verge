use super::{CmdResult, StringifyErr as _, WithErrorCode as _};
use crate::config::{Config, MixedPort, fixed_ip};
use crate::core::ai_social_probe::{self, AiSocialProbeResult};
use crate::core::chain_diag::{self, FixedIpChainReport};
use crate::core::cloud_sync;
use crate::core::fixed_ip_backup;
use crate::core::presets::{self, PresetCatalogResponse};
use crate::core::resources::ResourceSource;
use crate::core::traffic_ledger::{self, TrafficLedgerDelta, TrafficLedgerSnapshot};
use crate::core::vps_deploy::{VpsDeployRequest, VpsDeployResult, VpsMaintainRequest, VpsMaintainResult};
use crate::core::{CoreManager, handle};
use crate::feat;
use clash_verge_config_render::{
    FixedIpConfig, PresetCategory, preset_categories, render_preview_yaml_with_presets, sanitize_domain,
};
use serde::Serialize;
use serde_yaml_ng::{Mapping, Value};
use std::time::{Duration, Instant};
use tauri::AppHandle;

const EXIT_CHECK_ENDPOINTS: &[&str] = &["https://ipinfo.io/ip", "https://api.ip.sb/ip", "https://api.ipify.org"];

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FixedIpDiagnostics {
    pub chain_enabled: bool,
    pub chain_ready: bool,
    pub tun_enabled: bool,
    pub ipv6_disabled: bool,
    pub rule_mode: bool,
    pub current_mode: String,
    pub fail_closed: bool,
    pub mixed_port: u16,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FixedIpExitCheckResult {
    pub exit_ip: String,
    pub expected_ip: String,
    pub matched: bool,
    pub latency_ms: u32,
    pub endpoint: String,
}

#[tauri::command]
#[specta::specta]
pub async fn get_fixed_ip_config() -> CmdResult<FixedIpConfig> {
    let draft = Config::fixed_ip().await;
    Ok((**draft.latest_arc()).clone())
}

#[tauri::command]
#[specta::specta]
pub async fn save_fixed_ip_config(config: FixedIpConfig) -> CmdResult<FixedIpConfig> {
    fixed_ip::validate_fixed_ip_config(&config).with_error_code("FIXED_IP_INVALID_CONFIG")?;

    let _lock = Config::lock_config_write().await;

    let draft = Config::fixed_ip().await;
    let previous = (**draft.latest_arc()).clone();
    fixed_ip::check_new_ports(&config, &previous).with_error_code("FIXED_IP_PORT_CONFLICT")?;
    draft.edit_draft(|current| {
        *current = config.clone();
    });
    draft.apply();
    drop(draft);

    match CoreManager::global().update_config_forced().await {
        Ok(outcome) if outcome.is_valid() => {
            if let Err(err) = fixed_ip::save_fixed_ip_config(&config).await {
                let rollback = Config::fixed_ip().await;
                rollback.edit_draft(|current| {
                    *current = previous;
                });
                rollback.apply();
                drop(rollback);
                let _ = CoreManager::global().update_config_forced().await;
                return Err(err).with_error_code("FIXED_IP_SAVE_FAILED");
            }
            handle::Handle::refresh_clash();
            Ok(config)
        }
        Ok(outcome) => {
            let rollback = Config::fixed_ip().await;
            rollback.edit_draft(|current| {
                *current = previous;
            });
            rollback.apply();
            drop(rollback);
            let _ = CoreManager::global().update_config_forced().await;
            Err(super::coded_error(
                "FIXED_IP_APPLY_FAILED",
                format!("Mihomo 内核拒绝了新配置，已自动回滚到旧配置：{outcome}"),
            ))
        }
        Err(err) => {
            let rollback = Config::fixed_ip().await;
            rollback.edit_draft(|current| {
                *current = previous;
            });
            rollback.apply();
            drop(rollback);
            let _ = CoreManager::global().update_config_forced().await;
            Err(err).with_error_code("FIXED_IP_APPLY_FAILED")
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn get_fixed_ip_presets() -> Vec<PresetCategory> {
    preset_categories()
}

#[tauri::command]
#[specta::specta]
pub async fn get_fixed_ip_preset_catalog(force_refresh: Option<bool>) -> CmdResult<PresetCatalogResponse> {
    let response = presets::get_preset_catalog(force_refresh.unwrap_or(false)).await;
    if response.source == ResourceSource::Remote {
        cloud_sync::reload_fixed_ip_rules_if_active().await;
    }
    Ok(response)
}

#[tauri::command]
#[specta::specta]
pub async fn preview_fixed_ip_yaml(config: FixedIpConfig) -> CmdResult<String> {
    let catalog = presets::load_cached_or_builtin_presets().await;
    Ok(render_preview_yaml_with_presets(&config, Some(&catalog), true))
}

#[tauri::command]
#[specta::specta]
pub async fn diagnose_fixed_ip_chain() -> CmdResult<FixedIpChainReport> {
    let fixed_ip_cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    let mixed_port = MixedPort::effective().await;
    Ok(chain_diag::diagnose_fixed_ip_chain(&fixed_ip_cfg, mixed_port).await)
}

#[tauri::command]
#[specta::specta]
pub async fn get_fixed_ip_diagnostics() -> CmdResult<FixedIpDiagnostics> {
    let fixed_ip_cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    let tun_enabled = Config::verge().await.latest_arc().enable_tun_mode.unwrap_or(false);
    let mixed_port = MixedPort::effective().await;

    let clash = Config::clash().await.latest_arc();
    let ipv6_enabled = clash.0.get("ipv6").and_then(Value::as_bool).unwrap_or(false);
    let current_mode = clash.0.get("mode").and_then(Value::as_str).unwrap_or("rule").to_owned();
    drop(clash);

    Ok(FixedIpDiagnostics {
        chain_enabled: fixed_ip_cfg.enabled,
        chain_ready: fixed_ip_cfg.has_any_ready_chain(),
        tun_enabled,
        ipv6_disabled: !ipv6_enabled,
        rule_mode: current_mode.eq_ignore_ascii_case("rule"),
        current_mode,
        fail_closed: fixed_ip_cfg.fail_closed
            && fixed_ip_cfg
                .extra_profiles
                .iter()
                .filter(|p| p.enabled)
                .all(|p| p.fail_closed),
        mixed_port,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn fix_fixed_ip_leak_settings() -> CmdResult<FixedIpDiagnostics> {
    let mut patch = Mapping::new();
    patch.insert(Value::from("ipv6"), Value::from(false));
    feat::patch_clash(&patch)
        .await
        .with_error_code("FIXED_IP_FIX_LEAK_FAILED")?;

    feat::change_clash_mode("rule".into())
        .await
        .with_error_code("FIXED_IP_FIX_LEAK_FAILED")?;

    let mut updated = get_fixed_ip_config().await?;
    if !updated.fail_closed || updated.extra_profiles.iter().any(|p| p.enabled && !p.fail_closed) {
        updated.fail_closed = true;
        for profile in updated.extra_profiles.iter_mut().filter(|p| p.enabled) {
            profile.fail_closed = true;
        }
        save_fixed_ip_config(updated).await?;
    }

    get_fixed_ip_diagnostics().await
}

#[tauri::command]
#[specta::specta]
pub async fn verify_fixed_ip_exit(local_port: Option<u16>) -> CmdResult<FixedIpExitCheckResult> {
    let fixed_ip_cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    let (mixed_port, residential) = if let Some(port) = local_port {
        if !fixed_ip_cfg.local_ports().any(|p| p == port) {
            return Err(super::coded_error("FIXED_IP_PORT_INACTIVE", "请先保存并启用此专线"));
        }
        let residential = fixed_ip_cfg
            .extra_profiles
            .iter()
            .find(|p| p.is_ready() && p.local_port == Some(port))
            .map_or(&fixed_ip_cfg.residential, |p| &p.residential);
        (port, residential)
    } else {
        (MixedPort::effective().await, &fixed_ip_cfg.residential)
    };
    let expected_ip = if local_port.is_some() || fixed_ip_cfg.is_ready() {
        residential.server.trim().to_owned()
    } else {
        String::new()
    };

    let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{mixed_port}")).stringify_err()?;
    let client = reqwest::Client::builder()
        .proxy(proxy)
        .timeout(Duration::from_secs(12))
        .user_agent(concat!("AnchorIP/", env!("CARGO_PKG_VERSION")))
        .build()
        .stringify_err()?;

    let mut last_error = String::from("all exit IP endpoints failed");
    for &endpoint in EXIT_CHECK_ENDPOINTS {
        let start = Instant::now();
        match client.get(endpoint).send().await {
            Ok(resp) if resp.status().is_success() => match resp.text().await {
                Ok(body) => {
                    let exit_ip = body.trim().to_owned();
                    if let Ok(actual) = exit_ip.parse::<std::net::IpAddr>() {
                        let latency_ms = u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX);
                        let matched = expected_ip.parse::<std::net::IpAddr>() == Ok(actual);
                        return Ok(FixedIpExitCheckResult {
                            exit_ip,
                            expected_ip,
                            matched,
                            latency_ms,
                            endpoint: endpoint.to_owned(),
                        });
                    }
                }
                Err(err) => last_error = format!("{endpoint}: {err}"),
            },
            Ok(resp) => last_error = format!("{endpoint}: HTTP {}", resp.status()),
            Err(err) => last_error = format!("{endpoint}: {err}"),
        }
    }

    Err(super::coded_error("FIXED_IP_EXIT_CHECK_FAILED", last_error))
}

#[tauri::command]
#[specta::specta]
pub async fn deploy_vps_gost(app: AppHandle, request: VpsDeployRequest) -> CmdResult<VpsDeployResult> {
    let mixed_port = MixedPort::effective().await;

    crate::core::vps_deploy::deploy_vps_gost(app, request, mixed_port)
        .await
        .with_error_code("VPS_DEPLOY_FAILED")
}

#[tauri::command]
#[specta::specta]
pub async fn maintain_vps_gost(app: AppHandle, request: VpsMaintainRequest) -> CmdResult<VpsMaintainResult> {
    let mixed_port = MixedPort::effective().await;

    crate::core::vps_deploy::maintain_vps_gost(app, request, mixed_port)
        .await
        .with_error_code("VPS_MAINTAIN_FAILED")
}

#[tauri::command]
#[specta::specta]
pub fn get_traffic_ledger() -> TrafficLedgerSnapshot {
    traffic_ledger::get_snapshot()
}

#[tauri::command]
#[specta::specta]
pub async fn record_traffic_ledger_delta(delta: TrafficLedgerDelta) -> CmdResult<TrafficLedgerSnapshot> {
    Ok(traffic_ledger::record_delta(delta).await)
}

#[tauri::command]
#[specta::specta]
pub async fn set_traffic_budget_mb(limit_mb: u64) -> CmdResult<TrafficLedgerSnapshot> {
    Ok(traffic_ledger::set_monthly_limit_mb(limit_mb).await)
}

#[tauri::command]
#[specta::specta]
pub async fn reset_traffic_ledger(scope: String) -> CmdResult<TrafficLedgerSnapshot> {
    Ok(traffic_ledger::reset_ledger(&scope).await)
}

#[tauri::command]
#[specta::specta]
pub async fn probe_ai_social_access() -> CmdResult<Vec<AiSocialProbeResult>> {
    let fixed_ip_cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    if !fixed_ip_cfg.has_any_ready_chain() {
        return Err(super::coded_error(
            "FIXED_IP_NOT_READY",
            "请先开启并保存有效的固定住宅 IP 专线后再运行 AI / 社媒专项解锁检测，否则探测结果仅代表当前机场或直连出口。",
        ));
    }

    let mixed_port = MixedPort::effective().await;

    ai_social_probe::probe_ai_social_access(mixed_port)
        .await
        .with_error_code("AI_SOCIAL_PROBE_FAILED")
}

#[tauri::command]
#[specta::specta]
pub async fn export_fixed_ip_bundle(passphrase: String) -> CmdResult<String> {
    let cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    fixed_ip_backup::export_encrypted_bundle(&cfg, &passphrase).with_error_code("FIXED_IP_EXPORT_FAILED")
}

#[tauri::command]
#[specta::specta]
pub async fn import_fixed_ip_bundle(bundle: String, passphrase: String) -> CmdResult<FixedIpConfig> {
    let cfg =
        fixed_ip_backup::import_encrypted_bundle(&bundle, &passphrase).with_error_code("FIXED_IP_IMPORT_FAILED")?;
    save_fixed_ip_config(cfg).await
}

#[tauri::command]
#[specta::specta]
pub async fn quick_exclude_residential_domain(domain: String) -> CmdResult<FixedIpConfig> {
    let Some(clean) = sanitize_domain(&domain) else {
        return Err(super::coded_error("FIXED_IP_INVALID_DOMAIN", "无效域名"));
    };
    let mut cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    if !cfg.excluded_domains.iter().any(|d| d.eq_ignore_ascii_case(&clean)) {
        cfg.excluded_domains.push(clean);
    }
    save_fixed_ip_config(cfg).await
}

#[tauri::command]
#[specta::specta]
pub async fn quick_add_residential_domain(domain: String) -> CmdResult<FixedIpConfig> {
    let Some(clean) = sanitize_domain(&domain) else {
        return Err(super::coded_error("FIXED_IP_INVALID_DOMAIN", "无效域名"));
    };
    let mut cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    cfg.excluded_domains.retain(|d| !d.eq_ignore_ascii_case(&clean));
    if !cfg.custom_domains.iter().any(|d| d.eq_ignore_ascii_case(&clean)) {
        cfg.custom_domains.push(clean);
    }
    save_fixed_ip_config(cfg).await
}
