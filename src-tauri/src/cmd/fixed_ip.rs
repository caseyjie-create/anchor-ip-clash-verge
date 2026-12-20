use super::{CmdResult, StringifyErr as _, WithErrorCode as _};
use crate::config::{Config, MixedPort, exit_probe, fixed_ip};
use crate::core::ai_social_probe::{self, AiSocialProbeResult};
use crate::core::chain_diag::{self, FixedIpChainReport};
use crate::core::fixed_ip_backup;
use crate::core::presets::{self, PresetCatalogResponse};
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

const EXIT_CHECK_ENDPOINTS: &[&str] = &[
    "https://ipinfo.io/json",
    "https://api.ip.sb/ip",
    "https://api.ipify.org",
];

fn exit_reading(body: &str, family: Option<u8>) -> Option<(std::net::IpAddr, Option<String>)> {
    let json = serde_json::from_str::<serde_json::Value>(body).ok();
    let raw = json
        .as_ref()
        .and_then(|value| value.get("ip")?.as_str())
        .unwrap_or(body);
    let ip = raw.trim().parse::<std::net::IpAddr>().ok()?.to_canonical();
    if ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_multicast()
        || family.is_some_and(|version| {
            !matches!(
                (version, ip),
                (4, std::net::IpAddr::V4(_)) | (6, std::net::IpAddr::V6(_))
            )
        })
    {
        return None;
    }
    let location = json.and_then(|value| {
        let names = ["country", "city"]
            .into_iter()
            .filter_map(|field| value.get(field)?.as_str().map(str::trim))
            .filter(|s| !s.is_empty() && s.len() <= 100)
            .collect::<Vec<_>>();
        (!names.is_empty()).then(|| names.join(" · "))
    });
    Some((ip, location))
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FixedIpDiagnostics {
    pub chain_enabled: bool,
    pub chain_ready: bool,
    pub tun_enabled: bool,
    pub ipv6_disabled: bool,
    pub dns_enabled: Option<bool>,
    pub dns_intercept: Option<bool>,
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
    pub location: Option<String>,
}

#[tauri::command]
#[specta::specta]
pub async fn get_fixed_ip_config() -> CmdResult<FixedIpConfig> {
    let draft = Config::fixed_ip().await;
    fixed_ip::ensure_readable().with_error_code("FIXED_IP_READ_FAILED")?;
    Ok((**draft.latest_arc()).clone())
}

#[tauri::command]
#[specta::specta]
pub async fn save_fixed_ip_config(config: FixedIpConfig) -> CmdResult<FixedIpConfig> {
    apply_fixed_ip_config(config, false).await
}

pub(super) async fn apply_fixed_ip_config(config: FixedIpConfig, recovery: bool) -> CmdResult<FixedIpConfig> {
    let lock = Config::lock_config_write().await;
    apply_fixed_ip_locked(config, recovery, &lock).await
}

pub(super) async fn apply_fixed_ip_locked(
    config: FixedIpConfig,
    recovery: bool,
    _lock: &tokio::sync::MutexGuard<'_, ()>,
) -> CmdResult<FixedIpConfig> {
    fixed_ip::validate_fixed_ip_config(&config).with_error_code("FIXED_IP_INVALID_CONFIG")?;

    let draft = Config::fixed_ip().await;
    let previous = (**draft.latest_arc()).clone();
    fixed_ip::check_new_ports(&config, &previous).with_error_code("FIXED_IP_PORT_CONFLICT")?;
    let snapshot = crate::core::recovery::before_change(&previous, &config, recovery)
        .await
        .with_error_code("FIXED_IP_READ_FAILED")?;
    if !previous.enabled && !config.enabled && !fixed_ip::needs_recovery() {
        fixed_ip::save_fixed_ip_config(&config, snapshot)
            .await
            .with_error_code("FIXED_IP_SAVE_FAILED")?;
        draft.edit_draft(|current| *current = config.clone());
        draft.apply();
        return Ok(config);
    }
    draft.edit_draft(|current| {
        *current = config.clone();
    });
    draft.apply();
    drop(draft);

    let apply = CoreManager::global().update_config_forced();
    let result = if recovery {
        fixed_ip::APPLYING_RECOVERY.scope((), apply).await
    } else {
        apply.await
    };
    match result {
        Ok(outcome) if outcome.is_valid() => {
            if let Err(err) = fixed_ip::save_fixed_ip_config(&config, snapshot).await {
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
    presets::get_preset_catalog(force_refresh.unwrap_or(false))
        .await
        .map(|(catalog, _)| catalog)
        .with_error_code("PRESET_SYNC_FAILED")
}

#[tauri::command]
#[specta::specta]
pub async fn preview_fixed_ip_yaml(config: FixedIpConfig) -> CmdResult<String> {
    let catalog = presets::load_cached_or_builtin_presets().await;
    let runtime = Config::runtime().await.data_arc();
    let config = match runtime.config.as_ref() {
        Some(active) if config.enabled => {
            clash_verge_config_render::fixed_ip::preview_with_safe_targets(config, active)
        }
        _ => config,
    };
    Ok(render_preview_yaml_with_presets(&config, Some(&catalog), true))
}

#[tauri::command]
#[specta::specta]
pub async fn diagnose_fixed_ip_chain(
    profile_id: Option<String>,
    revision: Option<String>,
) -> CmdResult<FixedIpChainReport> {
    let lock = Config::lock_config_write().await;
    fixed_ip::ensure_readable().with_error_code("FIXED_IP_READ_FAILED")?;
    let saved = Config::fixed_ip().await.data_arc();
    let mut fixed_ip_cfg = (**saved).clone();
    let mut target = "Residential_ISP".to_owned();
    if let Some(id) = profile_id.filter(|id| id != "main") {
        let Some(profile) = saved
            .extra_profiles
            .iter()
            .find(|p| p.id == id && p.is_ready() && saved.enabled)
        else {
            return Err(super::coded_error("FIXED_IP_INACTIVE", "请先保存并启用所选专线"));
        };
        target = profile.residential_proxy_name();
        let previous = saved
            .extra_profiles
            .iter()
            .take_while(|p| p.id != id)
            .filter(|p| p.is_ready() && p.residential_proxy_name() == target)
            .count();
        if previous > 0 {
            target.push_str(&format!(" #{}", previous + 1));
        }
        fixed_ip_cfg.local_port = profile.local_port;
        fixed_ip_cfg.vps = profile.vps.clone();
        fixed_ip_cfg.residential = profile.residential.clone();
        fixed_ip_cfg.use_three_hop = profile.use_three_hop;
    }
    let mixed_port = MixedPort::effective().await;
    let routes = get_exit_routes().await?;
    drop(lock);
    if revision.is_some_and(|r| r != routes.revision) {
        return Err(super::coded_error("EXIT_ROUTE_CHANGED", "配置已变更，请重新体检"));
    }
    if fixed_ip_cfg.is_ready() && fixed_ip_cfg.use_three_hop {
        let upstream = routes.dialers.get(&target).and_then(|jump| routes.dialers.get(jump));
        if upstream.is_none_or(|name| matches!(name.as_str(), "REJECT" | "DIRECT" | "PASS" | "COMPATIBLE")) {
            return Err(super::coded_error(
                "EXIT_ENTRY_BLOCKED",
                "中转入口不可用，请重选地区或具体节点",
            ));
        }
    }
    let revision = if fixed_ip_cfg.is_ready() && fixed_ip_cfg.local_port.is_none() {
        Some(routes.revision.as_str())
    } else {
        None
    };
    let probe = if let Some(active) = revision {
        Some(selected_proxy(active, &target).await?.0)
    } else {
        None
    };
    let report = chain_diag::diagnose_fixed_ip_chain(&fixed_ip_cfg, mixed_port, probe).await;
    if let Some(active) = revision {
        selected_proxy(active, &target).await?;
    } else if routes.revision != get_exit_routes().await?.revision {
        return Err(super::coded_error("EXIT_ROUTE_CHANGED", "配置已变更，请重新体检"));
    }
    Ok(report)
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

    let runtime = Config::runtime().await.latest_arc();
    let dns_enabled = runtime.config.as_ref().map(|config| {
        config
            .get("dns")
            .and_then(|dns| dns.get("enable"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
    });
    let dns_intercept = runtime.config.as_ref().map(|config| {
        config.get("tun").is_some_and(|tun| {
            tun.get("enable").and_then(Value::as_bool) == Some(true)
                && tun
                    .get("dns-hijack")
                    .and_then(Value::as_sequence)
                    .is_some_and(|rules| !rules.is_empty())
        })
    });
    Ok(FixedIpDiagnostics {
        chain_enabled: fixed_ip_cfg.enabled,
        chain_ready: fixed_ip_cfg.has_any_ready_chain(),
        tun_enabled,
        ipv6_disabled: !ipv6_enabled,
        dns_enabled,
        dns_intercept,
        rule_mode: current_mode.eq_ignore_ascii_case("rule"),
        current_mode,
        fail_closed: fixed_ip_cfg.fail_closed
            && fixed_ip_cfg.backup_profile_id.is_none()
            && fixed_ip_cfg
                .extra_profiles
                .iter()
                .filter(|p| p.enabled)
                .all(|p| p.fail_closed && p.backup_profile_id.is_none()),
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
    if !updated.fail_closed
        || updated.backup_profile_id.is_some()
        || updated
            .extra_profiles
            .iter()
            .any(|p| p.enabled && (!p.fail_closed || p.backup_profile_id.is_some()))
    {
        updated.fail_closed = true;
        updated.backup_profile_id = None;
        for profile in updated.extra_profiles.iter_mut().filter(|p| p.enabled) {
            profile.fail_closed = true;
            profile.backup_profile_id = None;
        }
        save_fixed_ip_config(updated).await?;
    }

    get_fixed_ip_diagnostics().await
}

#[tauri::command]
#[specta::specta]
pub async fn get_exit_routes() -> CmdResult<exit_probe::ExitRoutes> {
    let runtime = Config::runtime().await.latest_arc();
    Ok(runtime
        .config
        .as_ref()
        .map_or_else(Default::default, exit_probe::routes))
}

async fn selected_proxy(revision: &str, outbound: &str) -> CmdResult<(reqwest::Proxy, String)> {
    let base = handle::Handle::mihomo().get_base_config().await.stringify_err()?;
    if !matches!(base.mode, tauri_plugin_mihomo::models::ClashMode::Rule) {
        return Err(super::coded_error("EXIT_CHECK_MODE", "请在规则模式下验证所选出口"));
    }
    let runtime = Config::runtime().await.latest_arc();
    runtime
        .config
        .as_ref()
        .and_then(|cfg| exit_probe::route_proxy(cfg, revision, outbound))
        .ok_or_else(|| super::coded_error("EXIT_ROUTE_CHANGED", "出口不可用或线路已变更，请刷新后重试"))
}

#[tauri::command]
#[specta::specta]
pub async fn verify_fixed_ip_exit(
    local_port: Option<u16>,
    outbound: Option<String>,
    revision: Option<String>,
    family: Option<u8>,
) -> CmdResult<FixedIpExitCheckResult> {
    // Resolving locally would test the client network instead of the selected proxy's egress.
    let endpoints: &[&str] = match family {
        None => EXIT_CHECK_ENDPOINTS,
        Some(4) => &["https://api.ipify.org"],
        Some(6) => &["https://api6.ipify.org"],
        Some(_) => return Err(super::coded_error("EXIT_CHECK_FAMILY", "仅支持 IPv4 和 IPv6")),
    };
    let revision = revision.as_deref().unwrap_or_default();
    let outbound = outbound.as_deref().unwrap_or_default();
    let (proxy, expected_ip) = if let Some(port) = local_port {
        let fixed_ip_cfg = Config::fixed_ip().await.latest_arc();
        if !fixed_ip_cfg.local_ports().any(|p| p == port) {
            return Err(super::coded_error("FIXED_IP_PORT_INACTIVE", "请先保存并启用此专线"));
        }
        let residential = fixed_ip_cfg
            .extra_profiles
            .iter()
            .find(|p| p.is_ready() && p.local_port == Some(port))
            .map_or(&fixed_ip_cfg.residential, |p| &p.residential);
        let proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{port}")).stringify_err()?;
        (proxy, residential.server.trim().to_owned())
    } else {
        selected_proxy(revision, outbound).await?
    };
    let client = reqwest::Client::builder()
        .proxy(proxy)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .user_agent(concat!("AnchorIP/", env!("CARGO_PKG_VERSION")))
        .build()
        .stringify_err()?;

    let mut last_error = String::from("all exit IP endpoints failed");
    for &endpoint in endpoints {
        let start = Instant::now();
        match client.get(endpoint).send().await {
            Ok(resp) if resp.status().is_success() => match resp.text().await {
                Ok(body) => {
                    if let Some((actual, location)) = exit_reading(&body, family) {
                        if local_port.is_none() {
                            selected_proxy(revision, outbound).await?;
                        }
                        let latency_ms = u32::try_from(start.elapsed().as_millis()).unwrap_or(u32::MAX);
                        let matched = expected_ip.parse::<std::net::IpAddr>() == Ok(actual);
                        return Ok(FixedIpExitCheckResult {
                            exit_ip: actual.to_string(),
                            location,
                            expected_ip,
                            matched,
                            latency_ms,
                            endpoint: endpoint.to_owned(),
                        });
                    }
                    last_error = format!("{endpoint}: invalid exit IP or address family");
                }
                Err(err) => last_error = format!("{endpoint}: {err}"),
            },
            Ok(resp) => last_error = format!("{endpoint}: HTTP {}", resp.status()),
            Err(err) => last_error = format!("{endpoint}: {err}"),
        }
    }

    Err(super::coded_error("FIXED_IP_EXIT_CHECK_FAILED", last_error))
}

#[cfg(test)]
mod exit_tests {
    use super::exit_reading;

    #[test]
    fn family_checks_cannot_report_the_other_stack_as_verified() {
        assert!(exit_reading("203.0.113.10", Some(6)).is_none());
        assert!(exit_reading("::ffff:203.0.113.10", Some(6)).is_none());
        assert!(exit_reading("2001:db8::2", Some(4)).is_none());
        assert!(exit_reading("2001:db8::2", Some(6)).is_some());
        assert!(exit_reading("127.0.0.1", Some(4)).is_none());
        assert!(exit_reading("not an address", None).is_none());
        let json = r#"{"ip":"203.0.113.5","country":"US","city":"Atlanta"}"#;
        assert_eq!(
            exit_reading(json, None).and_then(|(_, place)| place).as_deref(),
            Some("US · Atlanta")
        );
    }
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
pub async fn get_traffic_ledger() -> CmdResult<TrafficLedgerSnapshot> {
    traffic_ledger::get_snapshot()
        .await
        .with_error_code("TRAFFIC_READ_FAILED")
}

#[tauri::command]
#[specta::specta]
pub async fn record_traffic_ledger_delta(delta: TrafficLedgerDelta) -> CmdResult<TrafficLedgerSnapshot> {
    traffic_ledger::record_delta(delta)
        .await
        .with_error_code("TRAFFIC_SAVE_FAILED")
}

#[tauri::command]
#[specta::specta]
pub async fn set_traffic_budget_mb(limit_mb: u64) -> CmdResult<TrafficLedgerSnapshot> {
    traffic_ledger::set_monthly_limit_mb(limit_mb)
        .await
        .with_error_code("TRAFFIC_SAVE_FAILED")
}

#[tauri::command]
#[specta::specta]
pub async fn reset_traffic_ledger(scope: String) -> CmdResult<TrafficLedgerSnapshot> {
    traffic_ledger::reset_ledger(&scope)
        .await
        .with_error_code("TRAFFIC_SAVE_FAILED")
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
    let cfg = get_fixed_ip_config().await?;
    fixed_ip_backup::export_encrypted_bundle(&cfg, &passphrase).with_error_code("FIXED_IP_EXPORT_FAILED")
}

#[tauri::command]
#[specta::specta]
pub async fn import_fixed_ip_bundle(bundle: String, passphrase: String) -> CmdResult<FixedIpConfig> {
    let cfg =
        fixed_ip_backup::import_encrypted_bundle(&bundle, &passphrase).with_error_code("FIXED_IP_IMPORT_FAILED")?;
    apply_fixed_ip_config(cfg, true).await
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
