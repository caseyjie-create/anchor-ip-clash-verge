use crate::{
    core::recovery,
    utils::{dirs, help},
};
use anyhow::{Context as _, Result, bail, ensure};
use clash_verge_config_render::{ExitLockMode, FixedIpConfig};
use clash_verge_logging::{Type, logging};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_yaml_ng::{Mapping, Value};
use std::{
    collections::{BTreeMap, HashSet},
    path::Path,
    sync::{
        LazyLock,
        atomic::{AtomicBool, Ordering},
    },
};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FixedIpLockPause {
    pub profile_id: String,
    pub paused_at: i64,
    pub reason: String,
    pub expected_ip: Option<String>,
    pub observed_ip: Option<String>,
    pub expected_region: Option<String>,
    pub observed_region: Option<String>,
}

static READ_FAILED: AtomicBool = AtomicBool::new(false);
static BLOCK_TRAFFIC: AtomicBool = AtomicBool::new(false);
static LOCK_PAUSES: LazyLock<Mutex<BTreeMap<String, FixedIpLockPause>>> = LazyLock::new(|| Mutex::new(BTreeMap::new()));
tokio::task_local! {
    pub(crate) static APPLYING_RECOVERY: ();
}

pub(crate) fn paused_line_ids() -> HashSet<String> {
    LOCK_PAUSES.lock().keys().cloned().collect()
}

pub(crate) fn list_lock_pauses() -> Vec<FixedIpLockPause> {
    LOCK_PAUSES.lock().values().cloned().collect()
}

pub(crate) fn is_line_paused(profile_id: &str) -> bool {
    LOCK_PAUSES.lock().contains_key(profile_id)
}

pub(crate) fn is_outbound_paused(config: &FixedIpConfig, outbound: &str) -> bool {
    let pauses = LOCK_PAUSES.lock();
    if pauses.is_empty() {
        return false;
    }
    let resolved = config.resolved_line_proxy_names();
    pauses.keys().any(|line_id| {
        resolved
            .get(line_id)
            .is_some_and(|(_, res_name)| res_name == outbound)
    })
}

pub(crate) fn clear_recovery_flags_after_restore() {
    READ_FAILED.store(false, Ordering::Release);
    BLOCK_TRAFFIC.store(false, Ordering::Release);
    let snapshot = {
        let mut pauses = LOCK_PAUSES.lock();
        pauses.clear();
        pauses.clone()
    };
    persist_runtime_lock_pauses(&snapshot);
}

pub(crate) fn snapshot_lock_pauses() -> BTreeMap<String, FixedIpLockPause> {
    LOCK_PAUSES.lock().clone()
}

pub(crate) fn restore_lock_pauses(snapshot: BTreeMap<String, FixedIpLockPause>) {
    {
        *LOCK_PAUSES.lock() = snapshot.clone();
    }
    persist_runtime_lock_pauses(&snapshot);
}

pub(crate) fn set_line_lock_pause(pause: FixedIpLockPause) -> Vec<FixedIpLockPause> {
    let (list, snapshot) = {
        let mut pauses = LOCK_PAUSES.lock();
        pauses.insert(pause.profile_id.clone(), pause);
        (pauses.values().cloned().collect(), pauses.clone())
    };
    persist_runtime_lock_pauses(&snapshot);
    list
}

pub(crate) fn clear_line_lock_pause(profile_id: &str) -> Vec<FixedIpLockPause> {
    let (list, snapshot) = {
        let mut pauses = LOCK_PAUSES.lock();
        pauses.remove(profile_id);
        (pauses.values().cloned().collect(), pauses.clone())
    };
    persist_runtime_lock_pauses(&snapshot);
    list
}

pub(crate) fn persist_lock_pauses_to_path(path: &Path, pauses: &BTreeMap<String, FixedIpLockPause>) -> Result<()> {
    if pauses.is_empty() {
        match std::fs::remove_file(path) {
            Ok(()) => return Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(err) => return Err(err.into()),
        }
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec_pretty(pauses)?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, bytes)?;
    if let Err(rename_err) = std::fs::rename(&tmp, path) {
        // Windows rename fails if destination already exists on older FS paths; overwrite directly then clean tmp.
        std::fs::copy(&tmp, path).map_err(|_| rename_err)?;
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(())
}

pub(crate) fn load_lock_pauses_from_path(path: &Path) -> Result<BTreeMap<String, FixedIpLockPause>> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeMap::new()),
        Err(err) => return Err(err.into()),
    };
    let pauses: BTreeMap<String, FixedIpLockPause> =
        serde_json::from_slice(&bytes).context("cannot parse persisted fixed_ip_lock_pauses.json")?;
    Ok(pauses)
}

fn pause_matches_line_policy(
    pause: &FixedIpLockPause,
    mode: ExitLockMode,
    locked_ip: Option<&str>,
    locked_region: Option<&str>,
) -> bool {
    match mode {
        ExitLockMode::AlertOnly => false,
        ExitLockMode::ExactIpLock => pause.expected_ip.as_deref().is_none_or(|exp| Some(exp) == locked_ip),
        ExitLockMode::RegionLock => pause
            .expected_region
            .as_deref()
            .is_none_or(|exp| Some(exp) == locked_region),
    }
}

pub(crate) fn reconcile_persisted_pauses_against_config(
    pauses: &mut BTreeMap<String, FixedIpLockPause>,
    config: &FixedIpConfig,
) {
    if !config.enabled {
        pauses.clear();
        return;
    }
    pauses.retain(|id, pause| {
        if id == "main" {
            return config.is_ready()
                && pause_matches_line_policy(
                    pause,
                    config.exit_lock_mode,
                    config.locked_exit_ip.as_deref(),
                    config.locked_exit_region.as_deref(),
                );
        }
        config.extra_profiles.iter().any(|extra| {
            extra.id == *id
                && extra.enabled
                && extra.is_ready()
                && pause_matches_line_policy(
                    pause,
                    extra.exit_lock_mode,
                    extra.locked_exit_ip.as_deref(),
                    extra.locked_exit_region.as_deref(),
                )
        })
    });
}

fn persist_runtime_lock_pauses(pauses: &BTreeMap<String, FixedIpLockPause>) {
    #[cfg(not(test))]
    {
        if let Ok(path) = dirs::fixed_ip_lock_pauses_path()
            && let Err(err) = persist_lock_pauses_to_path(&path, pauses)
        {
            logging!(warn, Type::Config, "Could not persist fixed IP lock pauses: {err}");
        }
    }
    #[cfg(test)]
    let _ = pauses;
}

fn load_runtime_lock_pauses(config: &FixedIpConfig) {
    #[cfg(not(test))]
    {
        let Ok(path) = dirs::fixed_ip_lock_pauses_path() else {
            return;
        };
        match load_lock_pauses_from_path(&path) {
            Ok(mut loaded) => {
                let before_len = loaded.len();
                reconcile_persisted_pauses_against_config(&mut loaded, config);
                let changed = loaded.len() != before_len;
                *LOCK_PAUSES.lock() = loaded.clone();
                if changed {
                    persist_runtime_lock_pauses(&loaded);
                }
            }
            Err(err) => {
                logging!(
                    warn,
                    Type::Config,
                    "Failed to load persisted fixed IP lock pauses, starting empty: {err}"
                );
            }
        }
    }
    #[cfg(test)]
    let _ = config;
}

pub(crate) fn reconcile_lock_pauses_on_save(previous: &FixedIpConfig, next: &FixedIpConfig) {
    let snapshot = {
        let mut pauses = LOCK_PAUSES.lock();
        if pauses.is_empty() {
            return;
        }
        if !next.enabled || previous.enabled != next.enabled {
            pauses.clear();
            Some(pauses.clone())
        } else {
            if next.exit_lock_mode == ExitLockMode::AlertOnly
                || previous.exit_lock_mode != next.exit_lock_mode
                || previous.locked_exit_ip != next.locked_exit_ip
                || previous.locked_exit_region != next.locked_exit_region
                || previous.residential != next.residential
            {
                pauses.remove("main");
            }
            let active_ids: HashSet<&str> = next.extra_profiles.iter().map(|p| p.id.as_str()).collect();
            pauses.retain(|id, _| id == "main" || active_ids.contains(id.as_str()));
            for line in &next.extra_profiles {
                let prev = previous.extra_profiles.iter().find(|p| p.id == line.id);
                let changed = !next.enabled
                    || !line.enabled
                    || line.exit_lock_mode == ExitLockMode::AlertOnly
                    || prev.is_none_or(|old| {
                        old.exit_lock_mode != line.exit_lock_mode
                            || old.locked_exit_ip != line.locked_exit_ip
                            || old.locked_exit_region != line.locked_exit_region
                            || old.residential != line.residential
                    });
                if changed {
                    pauses.remove(&line.id);
                }
            }
            Some(pauses.clone())
        }
    };
    if let Some(s) = snapshot {
        persist_runtime_lock_pauses(&s);
    }
}

pub(crate) fn needs_recovery() -> bool {
    READ_FAILED.load(Ordering::Acquire)
}

pub(crate) fn ensure_readable() -> Result<()> {
    ensure!(
        !needs_recovery(),
        "专线文件读取失败，已锁定写入。请到设置中的恢复中心处理。"
    );
    Ok(())
}

pub(crate) fn protect_runtime(config: &mut Mapping, emergency: bool) {
    if APPLYING_RECOVERY.try_with(|_| ()).is_err()
        && (BLOCK_TRAFFIC.load(Ordering::Acquire) || emergency && needs_recovery())
    {
        config.insert("mode".into(), "rule".into());
        config.insert("rules".into(), Value::Sequence(vec!["MATCH,REJECT".into()]));
    }
}

/// Fail-closed protection when startup config generation/validation falls back to bare defaults
/// while a `fail_closed` Fixed IP chain is enabled.
pub(crate) fn protect_emergency_fallback(config: &mut Mapping, fixed_ip: &FixedIpConfig) {
    if APPLYING_RECOVERY.try_with(|_| ()).is_err()
        && (BLOCK_TRAFFIC.load(Ordering::Acquire) || needs_recovery() || fixed_ip.has_any_fail_closed_chain())
    {
        config.insert("mode".into(), "rule".into());
        config.insert("rules".into(), Value::Sequence(vec!["MATCH,REJECT".into()]));
    }
}

pub(crate) async fn read_config(path: &Path) -> Result<Option<FixedIpConfig>> {
    let bytes = match tokio::fs::read(path).await {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let yaml: Value = serde_yaml_ng::from_slice(&bytes).map_err(|_| anyhow::anyhow!("专线文件内容无法解析"))?;
    // A truncated mapping otherwise deserializes to the field defaults.
    ensure!(
        yaml["enabled"].is_bool() && yaml["vps"].is_mapping() && yaml["residential"].is_mapping(),
        "专线文件不完整"
    );
    let config = serde_yaml_ng::from_value(yaml).map_err(|_| anyhow::anyhow!("专线字段格式错误"))?;
    validate_fixed_ip_config(&config)?;
    Ok(Some(config))
}

pub(crate) async fn verify_on_disk(expected: &FixedIpConfig) -> Result<()> {
    ensure_readable()?;
    let current = read_config(&dirs::fixed_ip_path()?).await?;
    ensure!(
        current.unwrap_or_default() == *expected,
        "专线配置已在外部更改，请重新启动后再操作"
    );
    Ok(())
}

pub async fn load_fixed_ip_config() -> FixedIpConfig {
    let source = async { read_config(&dirs::fixed_ip_path()?).await }.await;
    let latest = recovery::fixed_snapshot(false).await;
    match source {
        Ok(Some(config)) => {
            if latest.ok().flatten().as_ref().is_none_or(|point| point.0 != config)
                && recovery::save_fixed_snapshot(&config, false).await.is_err()
            {
                logging!(warn, Type::Config, "Could not snapshot fixed IP settings");
            }
            load_runtime_lock_pauses(&config);
            return config;
        }
        Ok(None) if matches!(latest, Ok(None)) => return FixedIpConfig::default(),
        _ => {}
    }
    READ_FAILED.store(true, Ordering::Release);
    logging!(
        error,
        Type::Config,
        "Cannot load fixed_ip.yaml. Changes locked pending recovery."
    );
    if let Ok(Some((config, _))) = latest
        && config.enabled
    {
        load_runtime_lock_pauses(&config);
        return config;
    }
    BLOCK_TRAFFIC.store(true, Ordering::Release);
    FixedIpConfig::default()
}

pub fn validate_fixed_ip_config(config: &FixedIpConfig) -> Result<()> {
    use clash_verge_config_render::fixed_ip::validate_first_hop_selection;
    validate_first_hop_selection(config.first_hop_region.as_deref(), config.first_hop_pool.as_deref())
        .map_err(anyhow::Error::msg)?;
    let mut ids = HashSet::new();
    for profile in &config.extra_profiles {
        validate_first_hop_selection(profile.first_hop_region.as_deref(), profile.first_hop_pool.as_deref())
            .map_err(anyhow::Error::msg)?;
        if profile.id.trim().is_empty() || profile.id == "main" || !ids.insert(profile.id.as_str()) {
            bail!("地区专线标识为空或重复，请检查导入的专线配置");
        }
        if profile.name.contains([',', '\r', '\n']) {
            bail!("专线名称「{}」不能包含英文逗号或换行符", profile.name);
        }
    }
    let check_listener_auth = |label: &str, user: Option<&str>, pass: Option<&str>| -> Result<()> {
        if user.is_some_and(|u| u.contains(['\r', '\n', ':'])) || pass.is_some_and(|p| p.contains(['\r', '\n'])) {
            bail!("「{label}」独立端口认证账号或密码包含非法字符");
        }
        Ok(())
    };
    check_listener_auth(
        "主专线",
        config.local_port_username.as_deref(),
        config.local_port_password.as_deref(),
    )?;
    for profile in &config.extra_profiles {
        check_listener_auth(
            &profile.name,
            profile.local_port_username.as_deref(),
            profile.local_port_password.as_deref(),
        )?;
    }
    if !config.enabled {
        return Ok(());
    }
    clash_verge_config_render::fixed_ip::validate_backups(config).map_err(anyhow::Error::msg)?;
    let mut seen = HashSet::new();
    for port in config.local_ports() {
        if port < 1024 || !seen.insert(port) {
            bail!("专线本地端口 {port} 无效或重复，请使用 1024–65535 之间的独立端口");
        }
    }
    let main_has_any_input = !config.residential.server.trim().is_empty()
        || (!config.skip_vps_hop && !config.vps.server.trim().is_empty());
    let main_ready = config.is_ready();
    let has_ready_extra = config.extra_profiles.iter().any(|p| p.enabled && p.is_ready());
    if !main_ready && (main_has_any_input || !has_ready_extra) {
        if !config.skip_vps_hop && (config.vps.server.trim().is_empty() || config.vps.port == 0) {
            bail!("VPS server address and port must be configured when Fixed IP chain is enabled");
        }
        if config.residential.server.trim().is_empty() || config.residential.port == 0 {
            bail!("Residential IP server address and port must be configured when Fixed IP chain is enabled");
        }
    }
    for extra in config.extra_profiles.iter().filter(|p| p.enabled) {
        if (!extra.skip_vps_hop && !extra.vps.is_configured()) || !extra.residential.is_configured() {
            bail!(
                "Extra fixed IP profile '{}' must configure required VPS and Residential endpoints",
                extra.name
            );
        }
    }
    Ok(())
}

pub(crate) fn check_new_ports(config: &FixedIpConfig, previous: &FixedIpConfig) -> Result<()> {
    let bind_specs = config
        .local_port
        .filter(|_| config.is_ready())
        .map(|port| (port, config.local_port_allow_lan))
        .into_iter()
        .chain(
            config
                .extra_profiles
                .iter()
                .filter(|p| config.enabled && p.is_ready())
                .filter_map(|p| p.local_port.map(|port| (port, p.local_port_allow_lan))),
        );
    for (port, allow_lan) in bind_specs.filter(|(port, _)| !previous.local_ports().any(|p| p == *port)) {
        let ip = if allow_lan {
            std::net::Ipv4Addr::UNSPECIFIED
        } else {
            std::net::Ipv4Addr::LOCALHOST
        };
        let address = (ip, port);
        let _tcp = std::net::TcpListener::bind(address).with_context(|| format!("本机 TCP 端口 {port} 不可用"))?;
        let _udp = std::net::UdpSocket::bind(address).with_context(|| format!("本机 UDP 端口 {port} 不可用"))?;
    }
    Ok(())
}

pub(crate) fn check_rendered_ports(config: &Mapping) -> Result<()> {
    let Some(listeners) = config.get("listeners").and_then(Value::as_sequence) else {
        return Ok(());
    };
    for listener in listeners {
        let Some(name) = listener["name"]
            .as_str()
            .filter(|name| name.starts_with("AnchorIP_In_"))
        else {
            continue;
        };
        let Some(port) = listener["port"].as_u64() else {
            continue;
        };
        let reserved = crate::core::listener::proxy_listener_keys().any(|key| {
            config.get(key).is_some_and(|value| {
                value.as_u64() == Some(port) || value.as_str().and_then(|p| p.parse::<u64>().ok()) == Some(port)
            })
        });
        let overlaps = listeners.iter().any(|other| {
            !std::ptr::eq(other, listener)
                && (other["name"].as_str() == Some(name)
                    || other["port"].as_u64() == Some(port)
                    || other["port"].as_str().and_then(|p| p.parse::<u64>().ok()) == Some(port))
        });
        if reserved || overlaps {
            bail!("专线本地端口 {port} 与其他代理入口冲突");
        }
    }
    Ok(())
}

pub(crate) async fn save_fixed_ip_config(
    config: &FixedIpConfig,
    snapshot: Option<recovery::PendingPoint>,
) -> Result<()> {
    let path = dirs::fixed_ip_path().context("failed to resolve fixed_ip.yaml path")?;
    help::save_yaml(&path, config, Some("# AnchorIP Fixed Residential IP Config")).await?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        if let Err(err) = tokio::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).await {
            logging!(warn, Type::Config, "failed to tighten fixed_ip.yaml permissions: {err}");
        }
    }

    READ_FAILED.store(false, Ordering::Release);
    BLOCK_TRAFFIC.store(false, Ordering::Release);
    if let Some(point) = snapshot
        && point.commit().await.is_err()
    {
        logging!(warn, Type::Config, "Could not publish previous fixed IP settings");
    }
    if recovery::save_fixed_snapshot(config, false).await.is_err() {
        logging!(warn, Type::Config, "Could not snapshot new fixed IP settings");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn missing_file_is_new_but_corruption_is_not() -> Result<()> {
        let path = std::env::temp_dir().join(help::get_uid("aip-recovery-"));
        assert_eq!(read_config(&path).await?, None);
        for body in ["", "{}", "enabled: false", "vps: [", "unrelated: true"] {
            tokio::fs::write(&path, body).await?;
            assert!(read_config(&path).await.is_err());
        }
        let config = FixedIpConfig::default();
        help::save_yaml(&path, &config, None).await?;
        assert_eq!(read_config(&path).await?, Some(config));
        tokio::fs::remove_file(path).await?;
        Ok(())
    }

    #[test]
    fn rejects_duplicate_inbounds_and_mixed_port_collisions() -> Result<()> {
        let mut mapping: Mapping =
            serde_yaml_ng::from_str("mixed-port: 18101\nlisteners: [{name: AnchorIP_In_18101, port: 18101}]")?;
        assert!(check_rendered_ports(&mapping).is_err());
        mapping.remove("mixed-port");
        check_rendered_ports(&mapping)?;
        mapping["listeners"]
            .as_sequence_mut()
            .unwrap()
            .push(serde_yaml_ng::from_str("{name: custom, port: '18101'}")?);
        assert!(check_rendered_ports(&mapping).is_err());
        Ok(())
    }

    #[test]
    fn lock_pause_snapshot_restores_pauses_after_failed_save_rollback() {
        let orig = snapshot_lock_pauses();
        restore_lock_pauses(BTreeMap::new());

        set_line_lock_pause(FixedIpLockPause {
            profile_id: "main".to_owned(),
            paused_at: 1_700_000_000_000,
            reason: "IP changed".to_owned(),
            expected_ip: Some("203.0.113.10".to_owned()),
            observed_ip: Some("203.0.113.99".to_owned()),
            expected_region: None,
            observed_region: None,
        });
        assert!(is_line_paused("main"));

        let saved_snapshot = snapshot_lock_pauses();
        let mut prev = FixedIpConfig::default();
        prev.enabled = true;
        prev.exit_lock_mode = ExitLockMode::ExactIpLock;
        prev.locked_exit_ip = Some("203.0.113.10".to_owned());

        let mut candidate = prev.clone();
        candidate.locked_exit_ip = Some("203.0.113.99".to_owned());

        reconcile_lock_pauses_on_save(&prev, &candidate);
        assert!(!is_line_paused("main"));

        // Rollback after Mihomo apply failure must restore the previous pause record.
        restore_lock_pauses(saved_snapshot);
        assert!(is_line_paused("main"));

        // Restore global static state for test isolation.
        restore_lock_pauses(orig);
    }

    #[test]
    fn persisted_lock_pauses_roundtrip_and_prune_stale_lines() -> Result<()> {
        let path = std::env::temp_dir().join(format!("{}.json", help::get_uid("aip-lock-pauses-")));
        let mut pauses = BTreeMap::new();
        pauses.insert(
            "main".to_owned(),
            FixedIpLockPause {
                profile_id: "main".to_owned(),
                paused_at: 1_700_000_000_000,
                reason: "IP drifted".to_owned(),
                expected_ip: Some("203.0.113.18".to_owned()),
                observed_ip: Some("198.51.100.88".to_owned()),
                expected_region: None,
                observed_region: None,
            },
        );
        pauses.insert(
            "stale-extra".to_owned(),
            FixedIpLockPause {
                profile_id: "stale-extra".to_owned(),
                paused_at: 1_700_000_000_000,
                reason: "Region drifted".to_owned(),
                expected_ip: None,
                observed_ip: None,
                expected_region: Some("JP".to_owned()),
                observed_region: Some("US".to_owned()),
            },
        );

        persist_lock_pauses_to_path(&path, &pauses)?;
        let mut loaded = load_lock_pauses_from_path(&path)?;
        assert_eq!(loaded.len(), 2);

        let mut cfg = FixedIpConfig::default();
        cfg.enabled = true;
        cfg.skip_vps_hop = true;
        cfg.residential.server = "203.0.113.18".to_owned();
        cfg.residential.port = 8443;
        cfg.exit_lock_mode = ExitLockMode::ExactIpLock;
        cfg.locked_exit_ip = Some("203.0.113.18".to_owned());

        reconcile_persisted_pauses_against_config(&mut loaded, &cfg);
        assert!(loaded.contains_key("main"), "paused main line must survive restart");
        assert!(!loaded.contains_key("stale-extra"), "removed line must be pruned");

        // Changing locked IP or switching to alertOnly prunes the persisted pause.
        cfg.exit_lock_mode = ExitLockMode::AlertOnly;
        reconcile_persisted_pauses_against_config(&mut loaded, &cfg);
        assert!(loaded.is_empty());

        // Persisting an empty map cleans up the file.
        persist_lock_pauses_to_path(&path, &loaded)?;
        assert!(!path.exists());
        Ok(())
    }
}
