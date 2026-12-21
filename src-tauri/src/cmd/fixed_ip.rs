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
    FixedIpConfig, PresetCategory, ProtectedRouteImpact, RouteQuery, RouteSimulationResult,
    apply_fixed_ip_chain_with_options, audit_protected_routes, preset_categories, render_preview_yaml_with_presets,
    sanitize_domain, simulate_route, strip_anchor_generated_rules_for,
};
use clash_verge_logging::{Type, logging};
use serde::Serialize;
use serde_yaml_ng::{Mapping, Value};
use tauri::AppHandle;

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
    pub confirmed: bool,
    pub sampled_entry: Option<String>,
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
    let previous_pauses = fixed_ip::snapshot_lock_pauses();
    fixed_ip::reconcile_lock_pauses_on_save(&previous, &config);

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
                fixed_ip::restore_lock_pauses(previous_pauses);
                let _ = CoreManager::global().update_config_forced().await;
                return Err(err).with_error_code("FIXED_IP_SAVE_FAILED");
            }
            handle::Handle::refresh_clash();
            if previous.enabled != config.enabled
                || previous.use_three_hop != config.use_three_hop
                || previous.skip_vps_hop != config.skip_vps_hop
                || previous.local_port != config.local_port
                || previous.extra_profiles.len() != config.extra_profiles.len()
            {
                crate::core::telemetry::notify_fixed_ip_changed();
            }
            Ok(config)
        }
        Ok(outcome) => {
            let rollback = Config::fixed_ip().await;
            rollback.edit_draft(|current| {
                *current = previous;
            });
            rollback.apply();
            drop(rollback);
            fixed_ip::restore_lock_pauses(previous_pauses);
            // Only reload Mihomo if the rejected call wasn't a pure pre-apply Invalid/Busy outcome.
            if !matches!(
                outcome,
                crate::core::validate::ValidationOutcome::Invalid { .. }
                    | crate::core::validate::ValidationOutcome::Busy
                    | crate::core::validate::ValidationOutcome::Skipped { .. }
            ) && let Err(rb_err) = CoreManager::global().update_config_forced().await
            {
                logging!(warn, Type::Config, "Fixed IP rollback reload failed: {rb_err:#}");
            }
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
            fixed_ip::restore_lock_pauses(previous_pauses);
            if let Err(rb_err) = CoreManager::global().update_config_forced().await {
                logging!(warn, Type::Config, "Fixed IP rollback reload failed: {rb_err:#}");
            }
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
        fixed_ip_cfg.local_port_allow_lan = profile.local_port_allow_lan;
        fixed_ip_cfg.local_port_username = profile.local_port_username.clone();
        fixed_ip_cfg.local_port_password = profile.local_port_password.clone();
        fixed_ip_cfg.vps = profile.vps.clone();
        fixed_ip_cfg.residential = profile.residential.clone();
        fixed_ip_cfg.use_three_hop = profile.use_three_hop;
        fixed_ip_cfg.skip_vps_hop = profile.skip_vps_hop;
    }
    let mixed_port = MixedPort::effective().await;
    let routes = get_exit_routes().await?;
    drop(lock);
    if revision.is_some_and(|r| r != routes.revision) {
        return Err(super::coded_error("EXIT_ROUTE_CHANGED", "配置已变更，请重新体检"));
    }
    if fixed_ip_cfg.is_ready() && fixed_ip_cfg.use_three_hop {
        let upstream = if fixed_ip_cfg.skip_vps_hop {
            routes.dialers.get(&target)
        } else {
            routes.dialers.get(&target).and_then(|jump| routes.dialers.get(jump))
        };
        if upstream.is_none_or(|name| matches!(name.as_str(), "REJECT" | "DIRECT" | "PASS" | "COMPATIBLE")) {
            return Err(super::coded_error(
                "EXIT_ENTRY_BLOCKED",
                "中转入口不可用，请重选地区或具体节点",
            ));
        }
    }
    let report = if fixed_ip_cfg.is_ready() {
        let port = fixed_ip_cfg.local_port;
        let (proxy, expected, entry) = probe_path(port, &routes.revision, &target).await?;
        if expected != fixed_ip_cfg.residential.server.trim() || (fixed_ip_cfg.use_three_hop && entry.is_none()) {
            return Err(route_changed());
        }
        let witness = dedicated_witness(port, &routes.revision, &target, &expected).await?;
        let mut report = chain_diag::diagnose_fixed_ip_chain(&fixed_ip_cfg, mixed_port, Some((proxy, witness))).await;
        let (_, after, current) = probe_path(port, &routes.revision, &target).await?;
        if after != expected || current != entry {
            return Err(route_changed());
        }
        if let Some(intel) = report.exit_intel.as_mut() {
            intel.sampled_entry = entry;
        }
        report
    } else {
        chain_diag::diagnose_fixed_ip_chain(&fixed_ip_cfg, mixed_port, None).await
    };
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
    let runtime_dns_ipv6 = runtime
        .config
        .as_ref()
        .and_then(|config| config.get("dns"))
        .and_then(|dns| dns.get("ipv6"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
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
        ipv6_disabled: !ipv6_enabled && !runtime_dns_ipv6,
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

    let lock = Config::lock_config_write().await;
    fixed_ip::ensure_readable().with_error_code("FIXED_IP_READ_FAILED")?;
    let mut updated = (**Config::fixed_ip().await.latest_arc()).clone();
    let needs_save = !updated.fail_closed
        || updated.backup_profile_id.is_some()
        || !updated.block_quic
        || !updated.block_anthropic_ipv6
        || updated
            .extra_profiles
            .iter()
            .any(|p| p.enabled && (!p.fail_closed || p.backup_profile_id.is_some()));
    if needs_save {
        updated.fail_closed = true;
        updated.backup_profile_id = None;
        updated.block_quic = true;
        updated.block_anthropic_ipv6 = true;
        for profile in updated.extra_profiles.iter_mut().filter(|p| p.enabled) {
            profile.fail_closed = true;
            profile.backup_profile_id = None;
        }
        apply_fixed_ip_locked(updated, false, &lock).await?;
    }
    drop(lock);

    get_fixed_ip_diagnostics().await
}

#[tauri::command]
#[specta::specta]
pub async fn get_exit_routes() -> CmdResult<exit_probe::ExitRoutes> {
    let runtime = Config::runtime().await.data_arc();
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
    let runtime = Config::runtime().await.data_arc();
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
    let revision = revision.as_deref().unwrap_or_default();
    let outbound = outbound.as_deref().unwrap_or_default();
    let (proxy, expected_ip, sampled_entry) = probe_path(local_port, revision, outbound).await?;
    let witness = dedicated_witness(local_port, revision, outbound, &expected_ip).await?;
    let (reading, confirmed) = crate::core::exit_check::measure(proxy, witness, family)
        .await
        .map_err(|err| super::coded_error("FIXED_IP_EXIT_CHECK_FAILED", err))?;
    let (_, after, entry) = probe_path(local_port, revision, outbound).await?;
    if after != expected_ip || entry != sampled_entry {
        return Err(route_changed());
    }
    Ok(FixedIpExitCheckResult {
        exit_ip: reading.ip.to_string(),
        matched: crate::core::exit_check::public_ip(&expected_ip) == Some(reading.ip),
        confirmed,
        sampled_entry,
        expected_ip,
        latency_ms: reading.latency_ms,
        endpoint: reading.source.to_owned(),
        location: reading.location,
    })
}

fn route_changed() -> super::CommandFailure {
    super::coded_error("EXIT_ROUTE_CHANGED", "中转或出口已变更，结果已丢弃，请重新实测")
}

// A local listener can be occupied by another process. Cross-check it through the authenticated route.
async fn dedicated_witness(
    port: Option<u16>,
    revision: &str,
    outbound: &str,
    expected: &str,
) -> CmdResult<Option<reqwest::Proxy>> {
    if port.is_none() {
        return Ok(None);
    }
    let cfg = Config::fixed_ip().await.data_arc();
    if fixed_ip::is_outbound_paused(&cfg, outbound) {
        return Ok(None);
    }
    let (proxy, address) = selected_proxy(revision, outbound).await?;
    if expected != address {
        return Err(route_changed());
    }
    Ok(Some(proxy))
}

async fn probe_path(
    port: Option<u16>,
    revision: &str,
    outbound: &str,
) -> CmdResult<(reqwest::Proxy, String, Option<String>)> {
    let routes = get_exit_routes().await?;
    if routes.revision != revision {
        return Err(route_changed());
    }
    let paused_outbound = {
        let cfg = Config::fixed_ip().await.data_arc();
        fixed_ip::is_outbound_paused(&cfg, outbound)
    };
    let (proxy, expected) = if let Some(port) = port.filter(|_| !paused_outbound) {
        let base = handle::Handle::mihomo().get_base_config().await.stringify_err()?;
        if !matches!(base.mode, tauri_plugin_mihomo::models::ClashMode::Rule) {
            return Err(super::coded_error("EXIT_CHECK_MODE", "请在规则模式下验证所选出口"));
        }
        let cfg = Config::fixed_ip().await.data_arc();
        if !cfg.local_ports().any(|p| p == port) {
            return Err(route_changed());
        }
        let runtime = Config::runtime().await.data_arc();
        let config = runtime.config.as_ref().ok_or_else(route_changed)?;
        let (expected, auth) = exit_probe::pinned_listener(config, port, outbound).ok_or_else(route_changed)?;
        let mut proxy = reqwest::Proxy::all(format!("http://127.0.0.1:{port}")).stringify_err()?;
        if let Some((user, pass)) = auth {
            proxy = proxy.basic_auth(&user, &pass);
        }
        (proxy, expected)
    } else {
        selected_proxy(revision, outbound).await?
    };
    let entry_target = routes.dialers.get(outbound).and_then(|hop| {
        if hop == "US_VPS_Jump" || hop.starts_with("AnchorIP_VPS_") {
            routes.dialers.get(hop)
        } else {
            Some(hop)
        }
    });
    let entry = if let Some(target) = entry_target {
        let runtime = Config::runtime().await.data_arc();
        let mihomo = handle::Handle::mihomo();
        let view = feat::proxy_view::load_proxy_view(
            runtime.config.as_ref(),
            mihomo.get_proxies(),
            mihomo.get_proxy_providers(),
        )
        .await
        .stringify_err()?;
        Some(exit_probe::active_entry(&view, target).ok_or_else(route_changed)?)
    } else {
        None
    };
    Ok((proxy, expected, entry))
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
    let lock = Config::lock_config_write().await;
    fixed_ip::ensure_readable().with_error_code("FIXED_IP_READ_FAILED")?;
    let mut cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    if !cfg.excluded_domains.iter().any(|d| d.eq_ignore_ascii_case(&clean)) {
        cfg.excluded_domains.push(clean);
    }
    apply_fixed_ip_locked(cfg, false, &lock).await
}

#[tauri::command]
#[specta::specta]
pub async fn quick_add_residential_domain(domain: String) -> CmdResult<FixedIpConfig> {
    let Some(clean) = sanitize_domain(&domain) else {
        return Err(super::coded_error("FIXED_IP_INVALID_DOMAIN", "无效域名"));
    };
    let lock = Config::lock_config_write().await;
    fixed_ip::ensure_readable().with_error_code("FIXED_IP_READ_FAILED")?;
    let mut cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    cfg.excluded_domains
        .retain(|d| sanitize_domain(d).as_deref() != Some(clean.as_str()));
    if !cfg
        .custom_domains
        .iter()
        .any(|d| sanitize_domain(d).as_deref() == Some(clean.as_str()))
    {
        cfg.custom_domains.push(clean);
    }
    apply_fixed_ip_locked(cfg, false, &lock).await
}

/// Returns non-loopback local IPv4 addresses so LAN-shared dedicated ports can display copyable endpoints.
#[tauri::command]
#[specta::specta]
pub fn get_local_lan_ips() -> Vec<String> {
    let mut ips = Vec::new();
    for probe in ["1.1.1.1:80", "192.168.1.1:80", "10.0.0.1:80"] {
        if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0")
            && sock.connect(probe).is_ok()
            && let Ok(std::net::SocketAddr::V4(addr)) = sock.local_addr()
        {
            let ip = *addr.ip();
            if !ip.is_loopback() && !ip.is_unspecified() && !ip.is_link_local() {
                let s = ip.to_string();
                if !ips.contains(&s) {
                    ips.push(s);
                }
            }
        }
    }
    ips
}

fn percent_encode_userinfo(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            use std::fmt::Write as _;
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

/// Launches an interactive terminal window with `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` pre-set
/// to the selected dedicated Fixed IP port so CLI tools (e.g. Claude Code / Codex) run pinned cleanly.
#[tauri::command]
#[specta::specta]
pub fn launch_proxy_terminal(
    port: u16,
    username: Option<String>,
    password: Option<String>,
    label: Option<String>,
) -> CmdResult<()> {
    if port < 1024 {
        return Err(super::coded_error("INVALID_PORT", "无效的本机代理端口"));
    }
    let user = username.as_deref().map(str::trim).filter(|u| !u.is_empty());
    let pass = password.as_deref().filter(|p| !p.is_empty());
    if user.is_some_and(|u| u.contains(['\r', '\n']))
        || pass.is_some_and(|p| p.contains(['\r', '\n']))
    {
        return Err(super::coded_error("INVALID_AUTH", "认证凭据不能包含换行符"));
    }
    let auth_prefix = match (user, pass) {
        (Some(u), Some(p)) => format!("{}:{}@", percent_encode_userinfo(u), percent_encode_userinfo(p)),
        _ => String::new(),
    };
    let http_url = format!("http://{auth_prefix}127.0.0.1:{port}");
    let socks_url = format!("socks5h://{auth_prefix}127.0.0.1:{port}");
    let title = label
        .as_deref()
        .map(|s| {
            s.chars()
                .filter(|c| !c.is_control() && !matches!(c, '"' | '\'' | '\\' | '`' | '$'))
                .collect::<String>()
        })
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("AnchorIP :{port}"));

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt as _;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        let banner = format!(
            "$Host.UI.RawUI.WindowTitle = '{title}'; Write-Host '[AnchorIP] 已绑定独立固定 IP 端口 127.0.0.1:{port} (HTTP/SOCKS5)' -ForegroundColor Green; Write-Host '可直接运行 claude / codex / curl https://ipinfo.io/ip' -ForegroundColor Cyan"
        );
        std::process::Command::new("powershell.exe")
            .args(["-NoExit", "-Command", &banner])
            .env("HTTP_PROXY", &http_url)
            .env("HTTPS_PROXY", &http_url)
            .env("ALL_PROXY", &socks_url)
            .env("http_proxy", &http_url)
            .env("https_proxy", &http_url)
            .env("all_proxy", &socks_url)
            .env("NO_PROXY", "localhost,127.0.0.1,::1")
            .creation_flags(CREATE_NEW_CONSOLE)
            .spawn()
            .with_error_code("TERMINAL_LAUNCH_FAILED")?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        let sq = |v: &str| v.replace('\'', r"'\''");
        let shell_cmd = format!(
            "export HTTP_PROXY='{}' HTTPS_PROXY='{}' ALL_PROXY='{}' http_proxy='{}' https_proxy='{}' all_proxy='{}' NO_PROXY='localhost,127.0.0.1,::1'; printf '\\033]0;{}\\007'; echo '[AnchorIP] 已绑定独立固定 IP 端口 127.0.0.1:{} (HTTP/SOCKS5)'; echo '可直接运行 claude / codex / curl -s https://ipinfo.io/ip'",
            sq(&http_url),
            sq(&http_url),
            sq(&socks_url),
            sq(&http_url),
            sq(&http_url),
            sq(&socks_url),
            sq(&title),
            port
        );
        let applescript_cmd = shell_cmd.replace('\\', r"\\").replace('"', r#"\""#);
        let script = format!("tell application \"Terminal\"\n  activate\n  do script \"{applescript_cmd}\"\nend tell");
        std::process::Command::new("osascript")
            .args(["-e", &script])
            .spawn()
            .with_error_code("TERMINAL_LAUNCH_FAILED")?;
        Ok(())
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        std::process::Command::new("x-terminal-emulator")
            .env("HTTP_PROXY", &http_url)
            .env("HTTPS_PROXY", &http_url)
            .env("ALL_PROXY", &socks_url)
            .env("NO_PROXY", "localhost,127.0.0.1,::1")
            .spawn()
            .with_error_code("TERMINAL_LAUNCH_FAILED")?;
        Ok(())
    }
}

#[tauri::command]
#[specta::specta]
pub fn get_fixed_ip_lock_pauses() -> Vec<fixed_ip::FixedIpLockPause> {
    fixed_ip::list_lock_pauses()
}

async fn close_connections_for_line(cfg: &FixedIpConfig, profile_id: &str) {
    let resolved = cfg.resolved_line_proxy_names();
    let Some((group_name, res_name)) = resolved.get(profile_id) else {
        return;
    };
    let targets = [group_name.as_str(), res_name.as_str()];
    let mihomo = handle::Handle::mihomo();
    let Ok(snapshot) = mihomo.get_connections().await else {
        return;
    };
    let matching_ids: Vec<String> = snapshot
        .connections
        .unwrap_or_default()
        .into_iter()
        .filter(|conn| conn.chains.iter().any(|chain| targets.contains(&chain.as_str())))
        .map(|conn| conn.id)
        .collect();
    futures::future::join_all(matching_ids.into_iter().map(|id| async move {
        if let Err(err) = mihomo.close_connection(&id).await {
            logging!(warn, Type::Core, "Failed to close paused fixed-IP connection {id}: {err}");
        }
    }))
    .await;
}

#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn set_fixed_ip_lock_pause(
    profile_id: String,
    paused: bool,
    reason: Option<String>,
    expected_ip: Option<String>,
    observed_ip: Option<String>,
    expected_region: Option<String>,
    observed_region: Option<String>,
) -> CmdResult<Vec<fixed_ip::FixedIpLockPause>> {
    let line_id = if profile_id.trim().is_empty() {
        "main".to_owned()
    } else {
        profile_id.trim().to_owned()
    };
    let lock = Config::lock_config_write().await;
    let cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    if paused && !cfg.enabled {
        drop(lock);
        return Err(super::coded_error(
            "FIXED_IP_INACTIVE",
            "固定专线总开关未启用，跳过记录锁定暂停",
        ));
    }
    let was_paused = fixed_ip::is_line_paused(&line_id);
    let previous_entry = fixed_ip::list_lock_pauses()
        .into_iter()
        .find(|item| item.profile_id == line_id);

    let updated = if paused {
        fixed_ip::set_line_lock_pause(fixed_ip::FixedIpLockPause {
            profile_id: line_id.clone(),
            paused_at: chrono::Utc::now().timestamp_millis(),
            reason: reason
                .map(|s| s.trim().to_owned())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "出口与锁定基准不一致，已暂停该专线".to_owned()),
            expected_ip: expected_ip.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()),
            observed_ip: observed_ip.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()),
            expected_region: expected_region.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()),
            observed_region: observed_region.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty()),
        })
    } else {
        fixed_ip::clear_line_lock_pause(&line_id)
    };

    if cfg.enabled && was_paused != paused {
        let mut apply_res = CoreManager::global().update_config_forced().await;
        if matches!(apply_res, Ok(crate::core::validate::ValidationOutcome::Busy)) {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            apply_res = CoreManager::global().update_config_forced().await;
        }
        match apply_res {
            Ok(outcome) if outcome.is_valid() => {
                if paused {
                    close_connections_for_line(&cfg, &line_id).await;
                }
                handle::Handle::refresh_clash();
            }
            other => {
                if let Some(prev) = previous_entry {
                    fixed_ip::set_line_lock_pause(prev);
                } else {
                    fixed_ip::clear_line_lock_pause(&line_id);
                }
                let needs_resync = matches!(other, Err(_))
                    || matches!(
                        other,
                        Ok(ref outcome)
                            if !matches!(
                                outcome,
                                crate::core::validate::ValidationOutcome::Invalid { .. }
                                    | crate::core::validate::ValidationOutcome::Busy
                                    | crate::core::validate::ValidationOutcome::Skipped { .. }
                            )
                    );
                if needs_resync {
                    let _ = CoreManager::global().update_config_forced().await;
                }
                drop(lock);
                return match other {
                    Ok(outcome) => Err(super::coded_error(
                        "FIXED_IP_LOCK_PAUSE_FAILED",
                        format!("切换专线锁定暂停状态失败：{outcome}"),
                    )),
                    Err(err) => Err(err).with_error_code("FIXED_IP_LOCK_PAUSE_FAILED"),
                };
            }
        }
    } else if cfg.enabled && paused {
        close_connections_for_line(&cfg, &line_id).await;
    }

    drop(lock);
    Ok(updated)
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LocalApiPairing {
    pub port: u16,
    pub token: String,
    pub base_url: String,
    pub instance_file_path: String,
    pub pairing_code: String,
}

fn extract_yaml_rules(config: &Mapping) -> Vec<String> {
    config
        .get("rules")
        .and_then(Value::as_sequence)
        .map(|seq| seq.iter().filter_map(|v| v.as_str().map(ToOwned::to_owned)).collect())
        .unwrap_or_default()
}

#[tauri::command]
#[specta::specta]
pub async fn simulate_fixed_ip_route(mut query: RouteQuery) -> CmdResult<RouteSimulationResult> {
    let fixed_ip_cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    let paused = fixed_ip::paused_line_ids();
    let runtime = Config::runtime().await.data_arc();
    let (rules, find_process_off) = runtime.config.as_ref().map_or_else(
        || (Vec::new(), false),
        |cfg| {
            let off = cfg.get("find-process-mode").and_then(Value::as_str) == Some("off");
            (extract_yaml_rules(cfg), off)
        },
    );
    if query.mode.as_deref().is_none_or(|m| m.trim().is_empty()) {
        let mode = Config::clash()
            .await
            .data_arc()
            .0
            .get("mode")
            .and_then(Value::as_str)
            .unwrap_or("rule")
            .to_ascii_lowercase();
        query.mode = Some(mode);
    }
    Ok(simulate_route(&rules, &fixed_ip_cfg, &paused, find_process_off, &query))
}

#[tauri::command]
#[specta::specta]
pub async fn audit_fixed_ip_change(candidate: FixedIpConfig) -> CmdResult<Vec<ProtectedRouteImpact>> {
    let before_cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    let catalog = presets::load_cached_or_builtin_presets().await;
    let paused = fixed_ip::paused_line_ids();
    let runtime = Config::runtime().await.data_arc();
    let mut base_map = runtime.config.clone().unwrap_or_default();
    let before_rules = extract_yaml_rules(&base_map);
    strip_anchor_generated_rules_for(&mut base_map, &before_cfg);
    let after_map = apply_fixed_ip_chain_with_options(base_map, &candidate, Some(&catalog), &paused);
    let after_rules = extract_yaml_rules(&after_map);
    Ok(audit_protected_routes(
        &before_rules,
        &after_rules,
        &before_cfg,
        &candidate,
        &paused,
        &catalog,
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn get_process_tree_snapshot() -> CmdResult<Vec<tauri_plugin_clash_verge_sysinfo::ProcessTreeEntry>> {
    tokio::task::spawn_blocking(tauri_plugin_clash_verge_sysinfo::list_process_tree)
        .await
        .map_err(|err| super::coded_error("PROCESS_TREE_FAILED", format!("读取进程树失败：{err}")))
}

#[tauri::command]
#[specta::specta]
pub fn get_local_api_pairing() -> CmdResult<LocalApiPairing> {
    let (port, token, path) = crate::utils::server::embedded_server_pairing().with_error_code("LOCAL_API_UNAVAILABLE")?;
    let base_url = format!("http://127.0.0.1:{port}");
    let pairing_code = format!("anchor-v1:{port}:{token}");
    Ok(LocalApiPairing {
        port,
        token,
        base_url,
        instance_file_path: path.to_string_lossy().into_owned(),
        pairing_code,
    })
}

pub(crate) async fn bind_domain_to_fixed_ip_line(
    raw_domain: &str,
    line_id: &str,
    process_name: Option<String>,
) -> CmdResult<RouteSimulationResult> {
    let Some(domain) = sanitize_domain(raw_domain) else {
        return Err(super::coded_error("INVALID_DOMAIN", "域名格式无效，无法加入固定专线"));
    };
    let lock = Config::lock_config_write().await;
    fixed_ip::ensure_readable().with_error_code("FIXED_IP_READ_FAILED")?;
    let mut cfg = (**Config::fixed_ip().await.latest_arc()).clone();
    if !cfg.enabled {
        return Err(super::coded_error("FIXED_IP_INACTIVE", "固定专线总开关未启用"));
    }

    // Remove the domain from exclusions and from other lines (canonicalized) so the requested target wins cleanly.
    let same_domain = |raw: &str| sanitize_domain(raw).as_deref() == Some(domain.as_str());
    cfg.excluded_domains.retain(|d| !same_domain(d));
    if line_id == "main" {
        if !cfg.is_ready() {
            return Err(super::coded_error("FIXED_IP_NOT_READY", "主专线尚未配置完成"));
        }
        for extra in &mut cfg.extra_profiles {
            extra.custom_domains.retain(|d| !same_domain(d));
        }
        if !cfg.custom_domains.iter().any(|d| same_domain(d)) {
            cfg.custom_domains.push(domain.clone());
        }
    } else {
        cfg.custom_domains.retain(|d| !same_domain(d));
        let mut found = false;
        for extra in &mut cfg.extra_profiles {
            if extra.id == line_id {
                if !extra.is_ready() {
                    return Err(super::coded_error("FIXED_IP_NOT_READY", "所选专线尚未启用或配置不完整"));
                }
                if !extra.custom_domains.iter().any(|d| same_domain(d)) {
                    extra.custom_domains.push(domain.clone());
                }
                found = true;
            } else {
                extra.custom_domains.retain(|d| !same_domain(d));
            }
        }
        if !found {
            return Err(super::coded_error("FIXED_IP_LINE_NOT_FOUND", format!("未找到专线：{line_id}")));
        }
    }

    apply_fixed_ip_locked(cfg, false, &lock).await?;
    drop(lock);
    let clean_process = process_name
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty());
    simulate_fixed_ip_route(RouteQuery {
        host: domain,
        process_name: clean_process,
        ..Default::default()
    })
    .await
}
