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
    #[serde(default)]
    pub recovery_pending: bool,
    #[serde(default)]
    pub persist_error: Option<String>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum LockPauseLoadOutcome {
    FirstRunMissing,
    Loaded(BTreeMap<String, FixedIpLockPause>),
    Corrupted { reason: String },
    IoFailure { reason: String },
}

static READ_FAILED: AtomicBool = AtomicBool::new(false);
static BLOCK_TRAFFIC: AtomicBool = AtomicBool::new(false);
static LOCK_PAUSES: LazyLock<Mutex<BTreeMap<String, FixedIpLockPause>>> = LazyLock::new(|| Mutex::new(BTreeMap::new()));
#[cfg(not(test))]
static LOCK_PAUSE_CORRUPT_BACKUP_PENDING: AtomicBool = AtomicBool::new(false);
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
    let _ = persist_runtime_lock_pauses(&snapshot);
}

pub(crate) fn snapshot_lock_pauses() -> BTreeMap<String, FixedIpLockPause> {
    LOCK_PAUSES.lock().clone()
}

pub(crate) fn restore_lock_pauses(snapshot: BTreeMap<String, FixedIpLockPause>) {
    {
        *LOCK_PAUSES.lock() = snapshot.clone();
    }
    let _ = persist_runtime_lock_pauses(&snapshot);
}

pub(crate) fn set_line_lock_pause(mut pause: FixedIpLockPause) -> (Vec<FixedIpLockPause>, Option<String>) {
    let snapshot = {
        let mut pauses = LOCK_PAUSES.lock();
        pause.persist_error = None;
        pauses.insert(pause.profile_id.clone(), pause.clone());
        pauses.clone()
    };
    let persist_err = persist_runtime_lock_pauses(&snapshot).err();
    let list = if let Some(ref err_msg) = persist_err {
        let mut pauses = LOCK_PAUSES.lock();
        if let Some(entry) = pauses.get_mut(&pause.profile_id) {
            entry.persist_error = Some(err_msg.clone());
        }
        pauses.values().cloned().collect()
    } else {
        LOCK_PAUSES.lock().values().cloned().collect()
    };
    (list, persist_err)
}

pub(crate) fn clear_line_lock_pause(profile_id: &str) -> (Vec<FixedIpLockPause>, Option<String>) {
    let (list, snapshot) = {
        let mut pauses = LOCK_PAUSES.lock();
        pauses.remove(profile_id);
        (pauses.values().cloned().collect(), pauses.clone())
    };
    let persist_err = persist_runtime_lock_pauses(&snapshot).err();
    (list, persist_err)
}

pub(crate) fn check_resume_not_stale(profile_id: &str, expected_paused_at: Option<i64>) -> Result<(), String> {
    let Some(expected) = expected_paused_at else {
        return Ok(());
    };
    let pauses = LOCK_PAUSES.lock();
    let mismatch = pauses
        .get(profile_id)
        .filter(|current| current.paused_at != expected)
        .map(|current| current.paused_at);
    drop(pauses);
    if let Some(current_paused_at) = mismatch {
        return Err(format!(
            "stale resume rejected for {profile_id}: expected paused_at={expected}, current={current_paused_at}"
        ));
    }
    Ok(())
}

pub(crate) fn backup_corrupted_pause_file(path: &Path) -> std::result::Result<Option<std::path::PathBuf>, String> {
    if !path.exists() {
        return Ok(None);
    }
    if !path.is_file() {
        return Err(format!(
            "cannot back up non-file lock pauses path: {}",
            path.display()
        ));
    }
    let ts = chrono::Utc::now().timestamp_millis();
    let backup = path.with_extension(format!("json.corrupt.{ts}"));
    std::fs::copy(path, &backup).map_err(|err| {
        logging!(
            warn,
            Type::Config,
            "Could not back up corrupted lock pauses file before rewrite: {err}"
        );
        err.to_string()
    })?;
    Ok(Some(backup))
}

pub(crate) fn ensure_corrupt_pause_backup_ready(
    path: &Path,
    backup_pending: &AtomicBool,
) -> std::result::Result<(), String> {
    if backup_pending.load(Ordering::Acquire) {
        // Never overwrite or remove a corrupted/unreadable file unless its backup succeeds first.
        backup_corrupted_pause_file(path)?;
        backup_pending.store(false, Ordering::Release);
    }
    Ok(())
}

pub(crate) fn persist_lock_pauses_preserving_corrupt(
    path: &Path,
    pauses: &BTreeMap<String, FixedIpLockPause>,
    backup_pending: &AtomicBool,
) -> std::result::Result<(), String> {
    ensure_corrupt_pause_backup_ready(path, backup_pending)?;
    persist_lock_pauses_to_path(path, pauses).map_err(|err| {
        let msg = err.to_string();
        logging!(warn, Type::Config, "Could not persist fixed IP lock pauses: {msg}");
        msg
    })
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

pub(crate) fn load_lock_pauses_outcome(path: &Path) -> LockPauseLoadOutcome {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return LockPauseLoadOutcome::FirstRunMissing,
        Err(err) => {
            return LockPauseLoadOutcome::IoFailure {
                reason: err.to_string(),
            };
        }
    };
    match serde_json::from_slice::<BTreeMap<String, FixedIpLockPause>>(&bytes) {
        Ok(pauses) => LockPauseLoadOutcome::Loaded(pauses),
        Err(err) => LockPauseLoadOutcome::Corrupted {
            reason: err.to_string(),
        },
    }
}

#[cfg(test)]
pub(crate) fn load_lock_pauses_from_path(path: &Path) -> Result<BTreeMap<String, FixedIpLockPause>> {
    match load_lock_pauses_outcome(path) {
        LockPauseLoadOutcome::FirstRunMissing => Ok(BTreeMap::new()),
        LockPauseLoadOutcome::Loaded(map) => Ok(map),
        LockPauseLoadOutcome::Corrupted { reason } => bail!("cannot parse persisted fixed_ip_lock_pauses.json: {reason}"),
        LockPauseLoadOutcome::IoFailure { reason } => bail!("cannot read persisted fixed_ip_lock_pauses.json: {reason}"),
    }
}

pub(crate) fn build_recovery_pending_pauses(
    config: &FixedIpConfig,
    reason: &str,
) -> BTreeMap<String, FixedIpLockPause> {
    let mut pauses = BTreeMap::new();
    if !config.enabled {
        return pauses;
    }
    let now = chrono::Utc::now().timestamp_millis();
    let msg = format!("本地暂停记录异常，保护待恢复，请重新核验出口后再放行（{reason}）");
    if config.is_ready() && config.exit_lock_mode != ExitLockMode::AlertOnly {
        pauses.insert(
            "main".to_owned(),
            FixedIpLockPause {
                profile_id: "main".to_owned(),
                paused_at: now,
                reason: msg.clone(),
                expected_ip: config.locked_exit_ip.clone(),
                observed_ip: None,
                expected_region: config.locked_exit_region.clone(),
                observed_region: None,
                recovery_pending: true,
                persist_error: Some(reason.to_owned()),
            },
        );
    }
    for extra in &config.extra_profiles {
        if extra.enabled && extra.is_ready() && extra.exit_lock_mode != ExitLockMode::AlertOnly {
            pauses.insert(
                extra.id.clone(),
                FixedIpLockPause {
                    profile_id: extra.id.clone(),
                    paused_at: now,
                    reason: msg.clone(),
                    expected_ip: extra.locked_exit_ip.clone(),
                    observed_ip: None,
                    expected_region: extra.locked_exit_region.clone(),
                    observed_region: None,
                    recovery_pending: true,
                    persist_error: Some(reason.to_owned()),
                },
            );
        }
    }
    pauses
}

pub(crate) fn resolve_loaded_pauses(
    outcome: LockPauseLoadOutcome,
    config: &FixedIpConfig,
) -> (BTreeMap<String, FixedIpLockPause>, bool, bool) {
    match outcome {
        LockPauseLoadOutcome::FirstRunMissing => (BTreeMap::new(), false, false),
        LockPauseLoadOutcome::Loaded(mut loaded) => {
            let before_len = loaded.len();
            reconcile_persisted_pauses_against_config(&mut loaded, config);
            let changed = loaded.len() != before_len;
            (loaded, changed, false)
        }
        LockPauseLoadOutcome::Corrupted { reason } => (build_recovery_pending_pauses(config, &reason), false, true),
        LockPauseLoadOutcome::IoFailure { reason } => (build_recovery_pending_pauses(config, &reason), false, true),
    }
}

fn pause_matches_line_policy(mode: ExitLockMode) -> bool {
    // Keep persisted pauses across restarts whenever exit locking remains enabled for the line;
    // never silently unlock on restart merely because locked_exit_ip/locked_exit_region changed or is unset.
    mode != ExitLockMode::AlertOnly
}

pub(crate) fn reconcile_persisted_pauses_against_config(
    pauses: &mut BTreeMap<String, FixedIpLockPause>,
    config: &FixedIpConfig,
) {
    if !config.enabled {
        pauses.clear();
        return;
    }
    pauses.retain(|id, _| {
        if id == "main" {
            return config.is_ready() && pause_matches_line_policy(config.exit_lock_mode);
        }
        config.extra_profiles.iter().any(|extra| {
            extra.id == *id && extra.enabled && extra.is_ready() && pause_matches_line_policy(extra.exit_lock_mode)
        })
    });
}

pub(crate) fn ensure_runtime_corrupt_pause_backup_ready() -> std::result::Result<(), String> {
    #[cfg(not(test))]
    {
        let path = dirs::fixed_ip_lock_pauses_path().map_err(|err| err.to_string())?;
        ensure_corrupt_pause_backup_ready(&path, &LOCK_PAUSE_CORRUPT_BACKUP_PENDING)
    }
    #[cfg(test)]
    {
        Ok(())
    }
}

pub(crate) fn persist_lock_pauses_snapshot(pauses: &BTreeMap<String, FixedIpLockPause>) -> std::result::Result<(), String> {
    persist_runtime_lock_pauses(pauses)
}

fn persist_runtime_lock_pauses(pauses: &BTreeMap<String, FixedIpLockPause>) -> std::result::Result<(), String> {
    #[cfg(not(test))]
    {
        let path = dirs::fixed_ip_lock_pauses_path().map_err(|err| err.to_string())?;
        persist_lock_pauses_preserving_corrupt(&path, pauses, &LOCK_PAUSE_CORRUPT_BACKUP_PENDING)
    }
    #[cfg(test)]
    {
        let _ = pauses;
        Ok(())
    }
}

pub(crate) fn restore_lock_pauses_in_memory_only(snapshot: BTreeMap<String, FixedIpLockPause>) {
    *LOCK_PAUSES.lock() = snapshot;
}

fn load_runtime_lock_pauses(config: &FixedIpConfig) {
    #[cfg(not(test))]
    {
        let Ok(path) = dirs::fixed_ip_lock_pauses_path() else {
            return;
        };
        let outcome = load_lock_pauses_outcome(&path);
        let (loaded, should_persist, abnormal) = resolve_loaded_pauses(outcome, config);
        if abnormal {
            LOCK_PAUSE_CORRUPT_BACKUP_PENDING.store(true, Ordering::Release);
            logging!(
                warn,
                Type::Config,
                "Persisted fixed IP lock pauses file is unreadable or corrupted; holding {} exit-locked line(s) in recovery_pending state",
                loaded.len()
            );
        } else {
            LOCK_PAUSE_CORRUPT_BACKUP_PENDING.store(false, Ordering::Release);
        }
        *LOCK_PAUSES.lock() = loaded.clone();
        if should_persist {
            let _ = persist_runtime_lock_pauses(&loaded);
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
        } else {
            // Keep active lock pauses intact when only lockedExitIp/lockedExitRegion is edited via save_fixed_ip_config;
            // explicit verified resume must go through set_fixed_ip_lock_pause(paused: false, expected_paused_at).
            if next.exit_lock_mode == ExitLockMode::AlertOnly || previous.residential != next.residential {
                pauses.remove("main");
            }
            let active_ids: HashSet<&str> = next.extra_profiles.iter().map(|p| p.id.as_str()).collect();
            pauses.retain(|id, _| id == "main" || active_ids.contains(id.as_str()));
            for line in &next.extra_profiles {
                let prev = previous.extra_profiles.iter().find(|p| p.id == line.id);
                let changed = !next.enabled
                    || !line.enabled
                    || line.exit_lock_mode == ExitLockMode::AlertOnly
                    || prev.is_none_or(|old| old.residential != line.residential);
                if changed {
                    pauses.remove(&line.id);
                }
            }
        }
        Some(pauses.clone())
    };
    if let Some(s) = snapshot {
        let _ = persist_runtime_lock_pauses(&s);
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

pub(crate) async fn write_fixed_ip_yaml(config: &FixedIpConfig) -> Result<()> {
    let path = dirs::fixed_ip_path().context("failed to resolve fixed_ip.yaml path")?;
    help::save_yaml(&path, config, Some("# AnchorIP Fixed Residential IP Config")).await?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt as _;
        if let Err(err) = tokio::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).await {
            logging!(warn, Type::Config, "failed to tighten fixed_ip.yaml permissions: {err}");
        }
    }
    Ok(())
}

pub(crate) async fn commit_fixed_ip_recovery_snapshots(
    config: &FixedIpConfig,
    snapshot: Option<recovery::PendingPoint>,
) {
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
}

pub(crate) async fn save_fixed_ip_config(
    config: &FixedIpConfig,
    snapshot: Option<recovery::PendingPoint>,
) -> Result<()> {
    write_fixed_ip_yaml(config).await?;
    commit_fixed_ip_recovery_snapshots(config, snapshot).await;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CoreApplyFailure {
    pub message: String,
    pub needs_resync: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ExitSwapTxError {
    /// Pre-validation rejection or clean rollback where every layer was restored.
    Clean { code: &'static str, message: String },
    /// Double-fault: primary step failed and at least one rollback layer also failed.
    IncompleteRollback {
        primary_error: String,
        rollback_errors: Vec<String>,
    },
}

impl ExitSwapTxError {
    pub(crate) const fn code(&self) -> &'static str {
        match self {
            Self::Clean { code, .. } => code,
            Self::IncompleteRollback { .. } => "FIXED_IP_LOCK_ROLLBACK_INCOMPLETE",
        }
    }

    pub(crate) fn message(&self) -> String {
        match self {
            Self::Clean { message, .. } => message.clone(),
            Self::IncompleteRollback {
                primary_error,
                rollback_errors,
            } => format!(
                "配置恢复未完成，请暂时停止使用该专线。部分状态未能回滚：{}（原始错误：{}）",
                rollback_errors.join("；"),
                primary_error
            ),
        }
    }
}

#[allow(async_fn_in_trait)]
pub(crate) trait ExitSwapTxOps {
    fn ensure_corrupt_pause_backup_ready(&mut self) -> std::result::Result<(), String>;
    async fn write_config(&mut self, cfg: &FixedIpConfig) -> std::result::Result<(), String>;
    fn persist_pauses(&mut self, pauses: &BTreeMap<String, FixedIpLockPause>) -> std::result::Result<(), String>;
    async fn apply_memory_state(
        &mut self,
        cfg: Option<&FixedIpConfig>,
        pauses: BTreeMap<String, FixedIpLockPause>,
    );
    async fn apply_core(&mut self) -> std::result::Result<(), CoreApplyFailure>;
    async fn resync_core_after_rollback(&mut self) -> std::result::Result<(), String>;
}

/// Shared production and test transaction kernel for atomic exit-swap + resume.
/// Guarantees that any rollback failure surfaces as `ExitSwapTxError::IncompleteRollback`
/// instead of falsely claiming complete rollback.
pub(crate) async fn execute_exit_swap_transaction<O: ExitSwapTxOps>(
    line_id: &str,
    expected_paused_at: i64,
    previous_cfg: &FixedIpConfig,
    next_cfg: &FixedIpConfig,
    previous_pauses: &BTreeMap<String, FixedIpLockPause>,
    ops: &mut O,
) -> std::result::Result<(FixedIpConfig, BTreeMap<String, FixedIpLockPause>), ExitSwapTxError> {
    match previous_pauses.get(line_id) {
        Some(existing) if existing.paused_at == expected_paused_at => {}
        Some(existing) => {
            return Err(ExitSwapTxError::Clean {
                code: "FIXED_IP_LOCK_STALE_RESUME",
                message: format!(
                    "暂停记录已更新（原 {}，当前 {}），请重新双源检测后再恢复",
                    expected_paused_at, existing.paused_at
                ),
            });
        }
        None => {
            return Err(ExitSwapTxError::Clean {
                code: "FIXED_IP_LOCK_STALE_RESUME",
                message: "该专线当前未处于锁定暂停状态，已取消此次恢复操作".to_owned(),
            });
        }
    }

    // Step 1: Ensure any corrupted pause file backup succeeds BEFORE touching fixed_ip.yaml.
    if let Err(err_msg) = ops.ensure_corrupt_pause_backup_ready() {
        return Err(ExitSwapTxError::Clean {
            code: "FIXED_IP_LOCK_PERSIST_FAILED",
            message: format!("备份损坏的暂停记录文件失败，已保持专线暂停且未修改基准：{err_msg}"),
        });
    }

    let cfg_changed = next_cfg != previous_cfg;

    // Step 2: Persist updated fixed_ip.yaml BEFORE removing the pause file so a hard crash
    // between disk writes still boots fail-closed paused (never silently unblocked).
    if cfg_changed && let Err(err_msg) = ops.write_config(next_cfg).await {
        return Err(ExitSwapTxError::Clean {
            code: "FIXED_IP_SAVE_FAILED",
            message: err_msg,
        });
    }

    // Step 3: Persist updated fixed_ip_lock_pauses.json. On failure, roll back fixed_ip.yaml immediately.
    let mut next_pauses = previous_pauses.clone();
    next_pauses.remove(line_id);
    if let Err(err_msg) = ops.persist_pauses(&next_pauses) {
        let mut rollback_errors = Vec::new();
        if cfg_changed && let Err(rb_err) = ops.write_config(previous_cfg).await {
            rollback_errors.push(format!("恢复 fixed_ip.yaml 失败：{rb_err}"));
        }
        if !rollback_errors.is_empty() {
            let mut degraded = previous_pauses.clone();
            if let Some(entry) = degraded.get_mut(line_id) {
                entry.recovery_pending = true;
                entry.persist_error = Some(rollback_errors.join("; "));
            }
            ops.apply_memory_state(None, degraded).await;
            return Err(ExitSwapTxError::IncompleteRollback {
                primary_error: format!("更新本地暂停记录文件失败：{err_msg}"),
                rollback_errors,
            });
        }
        return Err(ExitSwapTxError::Clean {
            code: "FIXED_IP_LOCK_PERSIST_FAILED",
            message: format!("更新本地暂停记录文件失败，已回滚基准修改并保持专线暂停：{err_msg}"),
        });
    }

    // Step 4: Update in-memory config & pauses and trigger Mihomo core reload.
    ops.apply_memory_state(cfg_changed.then_some(next_cfg), next_pauses.clone())
        .await;

    match ops.apply_core().await {
        Ok(()) => Ok((next_cfg.clone(), next_pauses)),
        Err(core_fail) => {
            // Roll back all layers: pause file first (fail-closed on crash), fixed_ip.yaml,
            // in-memory state, and core resync if core state may have been dirtied.
            let mut rollback_errors = Vec::new();
            let mut restored_pauses = previous_pauses.clone();

            if let Err(persist_rb_err) = ops.persist_pauses(&restored_pauses) {
                rollback_errors.push(format!("恢复本地暂停记录失败：{persist_rb_err}"));
                if let Some(entry) = restored_pauses.get_mut(line_id) {
                    entry.recovery_pending = true;
                    entry.persist_error = Some(persist_rb_err);
                }
            }

            if cfg_changed && let Err(cfg_rb_err) = ops.write_config(previous_cfg).await {
                rollback_errors.push(format!("恢复 fixed_ip.yaml 失败：{cfg_rb_err}"));
                if let Some(entry) = restored_pauses.get_mut(line_id) {
                    entry.recovery_pending = true;
                    entry.persist_error = Some(match entry.persist_error.take() {
                        Some(prev) => format!("{prev}; {cfg_rb_err}"),
                        None => cfg_rb_err,
                    });
                }
            }

            ops.apply_memory_state(cfg_changed.then_some(previous_cfg), restored_pauses.clone())
                .await;

            if core_fail.needs_resync
                && let Err(core_rb_err) = ops.resync_core_after_rollback().await
            {
                rollback_errors.push(format!("回滚后重载内核失败：{core_rb_err}"));
                if let Some(entry) = restored_pauses.get_mut(line_id) {
                    entry.recovery_pending = true;
                    entry.persist_error = Some(match entry.persist_error.take() {
                        Some(prev) => format!("{prev}; {core_rb_err}"),
                        None => core_rb_err,
                    });
                }
                ops.apply_memory_state(None, restored_pauses).await;
            }

            if !rollback_errors.is_empty() {
                return Err(ExitSwapTxError::IncompleteRollback {
                    primary_error: format!("内核重载失败：{}", core_fail.message),
                    rollback_errors,
                });
            }

            Err(ExitSwapTxError::Clean {
                code: "FIXED_IP_LOCK_PAUSE_FAILED",
                message: format!("内核重载失败，已完整回滚基准并保持专线暂停：{}", core_fail.message),
            })
        }
    }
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

    static TEST_LOCK_PAUSE_GUARD: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn lock_pause_snapshot_restores_pauses_after_failed_save_rollback() {
        let _guard = TEST_LOCK_PAUSE_GUARD
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let orig = snapshot_lock_pauses();
        restore_lock_pauses(BTreeMap::new());

        let _ = set_line_lock_pause(FixedIpLockPause {
            profile_id: "main".to_owned(),
            paused_at: 1_700_000_000_000,
            reason: "IP changed".to_owned(),
            expected_ip: Some("203.0.113.10".to_owned()),
            observed_ip: Some("203.0.113.99".to_owned()),
            expected_region: None,
            observed_region: None,
            recovery_pending: false,
            persist_error: None,
        });
        assert!(is_line_paused("main"));

        let saved_snapshot = snapshot_lock_pauses();
        let mut prev = FixedIpConfig::default();
        prev.enabled = true;
        prev.exit_lock_mode = ExitLockMode::ExactIpLock;
        prev.locked_exit_ip = Some("203.0.113.10".to_owned());

        let mut candidate = prev.clone();
        // Directly editing locked_exit_ip in save_fixed_ip_config must NOT bypass an active lock pause.
        candidate.locked_exit_ip = Some("203.0.113.99".to_owned());
        reconcile_lock_pauses_on_save(&prev, &candidate);
        assert!(
            is_line_paused("main"),
            "editing locked_exit_ip without verified resume must keep pause active"
        );

        // Explicitly disabling lock protection (AlertOnly) clears the pause, and rollback restores it.
        candidate.exit_lock_mode = ExitLockMode::AlertOnly;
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
                recovery_pending: false,
                persist_error: None,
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
                recovery_pending: false,
                persist_error: None,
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

        // Changing locked_exit_ip (or leaving it unset for legacy references) must NOT silently unlock on restart.
        cfg.locked_exit_ip = Some("203.0.113.89".to_owned());
        reconcile_persisted_pauses_against_config(&mut loaded, &cfg);
        assert!(
            loaded.contains_key("main"),
            "pause must survive restart even if locked_exit_ip differs from pause.expected_ip"
        );
        cfg.locked_exit_ip = None;
        reconcile_persisted_pauses_against_config(&mut loaded, &cfg);
        assert!(
            loaded.contains_key("main"),
            "pause must survive restart when locked_exit_ip is unset"
        );

        // Explicitly switching to AlertOnly prunes the persisted pause.
        cfg.exit_lock_mode = ExitLockMode::AlertOnly;
        reconcile_persisted_pauses_against_config(&mut loaded, &cfg);
        assert!(loaded.is_empty());

        // Persisting an empty map cleans up the file.
        persist_lock_pauses_to_path(&path, &loaded)?;
        assert!(!path.exists());
        Ok(())
    }

    #[test]
    fn corrupted_or_unreadable_pause_file_holds_only_exit_locked_lines_and_preserves_file() -> Result<()> {
        let dir = std::env::temp_dir().join(help::get_uid("aip-a3-pauses-"));
        std::fs::create_dir_all(&dir)?;

        let mut cfg = FixedIpConfig::default();
        cfg.enabled = true;
        cfg.skip_vps_hop = true;
        cfg.residential.server = "203.0.113.18".to_owned();
        cfg.residential.port = 8443;
        cfg.exit_lock_mode = ExitLockMode::ExactIpLock;
        cfg.locked_exit_ip = Some("203.0.113.18".to_owned());

        let mut alert_line: clash_verge_config_render::FixedIpRouteProfile =
            serde_json::from_str(r#"{"id":"alert-only","name":"Alert"}"#)?;
        alert_line.enabled = true;
        alert_line.skip_vps_hop = true;
        alert_line.residential.server = "198.51.100.10".to_owned();
        alert_line.residential.port = 8443;
        alert_line.exit_lock_mode = ExitLockMode::AlertOnly;

        let mut region_line = alert_line.clone();
        region_line.id = "jp-locked".to_owned();
        region_line.name = "JP".to_owned();
        region_line.exit_lock_mode = ExitLockMode::RegionLock;
        region_line.locked_exit_region = Some("JP".to_owned());

        let mut disabled_locked = region_line.clone();
        disabled_locked.id = "disabled-locked".to_owned();
        disabled_locked.enabled = false;

        cfg.extra_profiles = vec![alert_line, region_line, disabled_locked];

        // 1. First run missing file -> clean empty table, not abnormal.
        let missing_path = dir.join("missing.json");
        let (first_map, first_persist, first_abnormal) =
            resolve_loaded_pauses(load_lock_pauses_outcome(&missing_path), &cfg);
        assert!(first_map.is_empty());
        assert!(!first_persist);
        assert!(!first_abnormal);

        // 2. Corrupted JSON file -> ONLY enabled exit-locked lines enter recovery_pending, file preserved untouched.
        let corrupt_path = dir.join("corrupt.json");
        std::fs::write(&corrupt_path, "{broken-json")?;
        let (corrupt_map, corrupt_persist, corrupt_abnormal) =
            resolve_loaded_pauses(load_lock_pauses_outcome(&corrupt_path), &cfg);
        assert!(corrupt_abnormal);
        assert!(!corrupt_persist, "must not overwrite original corrupt file during load");
        assert!(corrupt_map.get("main").is_some_and(|p| p.recovery_pending));
        assert!(corrupt_map.get("jp-locked").is_some_and(|p| p.recovery_pending));
        assert!(!corrupt_map.contains_key("alert-only"), "alertOnly must not be paused");
        assert!(!corrupt_map.contains_key("disabled-locked"), "disabled line must not be paused");
        assert_eq!(std::fs::read_to_string(&corrupt_path)?, "{broken-json");
        assert!(backup_corrupted_pause_file(&corrupt_path).is_ok());
        let backups: Vec<_> = std::fs::read_dir(&dir)?
            .filter_map(std::result::Result::ok)
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with("corrupt.json.corrupt.")
            })
            .collect();
        assert_eq!(backups.len(), 1, "corrupted pause file must be backed up before rewrite");

        // 2b. When backup fails (e.g., target path is a directory or cannot be copied),
        // persist_lock_pauses_preserving_corrupt must refuse to overwrite and keep pending=true.
        let backup_fail_dir = dir.join("backup-fail.json");
        std::fs::create_dir_all(&backup_fail_dir)?;
        let pending_flag = AtomicBool::new(true);
        let persist_res =
            persist_lock_pauses_preserving_corrupt(&backup_fail_dir, &BTreeMap::new(), &pending_flag);
        assert!(
            persist_res.is_err(),
            "must fail rather than overwrite when corrupted-file backup fails"
        );
        assert!(
            pending_flag.load(Ordering::Relaxed),
            "CORRUPT_BACKUP_PENDING must remain true after backup failure"
        );
        assert!(
            backup_fail_dir.is_dir(),
            "original entry must remain untouched after backup failure"
        );

        // 3. I/O failure (directory where a file is expected) -> same fail-closed recovery_pending.
        let unreadable_dir = dir.join("unreadable.json");
        std::fs::create_dir_all(&unreadable_dir)?;
        let (io_map, io_persist, io_abnormal) =
            resolve_loaded_pauses(load_lock_pauses_outcome(&unreadable_dir), &cfg);
        assert!(io_abnormal);
        assert!(!io_persist);
        assert!(io_map.contains_key("main"));
        assert!(io_map.contains_key("jp-locked"));
        assert!(!io_map.contains_key("alert-only"));

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }

    #[test]
    fn stale_resume_cannot_clear_newer_pause() {
        let _guard = TEST_LOCK_PAUSE_GUARD
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let orig = snapshot_lock_pauses();
        restore_lock_pauses(BTreeMap::new());

        let _ = set_line_lock_pause(FixedIpLockPause {
            profile_id: "main".to_owned(),
            paused_at: 2_000,
            reason: "newer pause".to_owned(),
            expected_ip: Some("203.0.113.18".to_owned()),
            observed_ip: Some("203.0.113.99".to_owned()),
            expected_region: None,
            observed_region: None,
            recovery_pending: false,
            persist_error: None,
        });
        assert!(check_resume_not_stale("main", Some(1_000)).is_err());
        assert!(check_resume_not_stale("main", Some(2_000)).is_ok());

        restore_lock_pauses(orig);
    }

    #[tokio::test]
    async fn exit_swap_transaction_rolls_back_all_layers_on_each_failure() -> Result<()> {
        let dir = std::env::temp_dir().join(help::get_uid("aip-swap-tx-"));
        std::fs::create_dir_all(&dir)?;

        let mut prev_cfg = FixedIpConfig::default();
        prev_cfg.enabled = true;
        prev_cfg.skip_vps_hop = true;
        prev_cfg.residential.server = "203.0.113.18".to_owned();
        prev_cfg.residential.port = 8443;
        prev_cfg.exit_lock_mode = ExitLockMode::ExactIpLock;
        prev_cfg.locked_exit_ip = Some("203.0.113.18".to_owned());

        let mut next_cfg = prev_cfg.clone();
        next_cfg.locked_exit_ip = Some("203.0.113.89".to_owned());

        let mut prev_pauses = BTreeMap::new();
        prev_pauses.insert(
            "main".to_owned(),
            FixedIpLockPause {
                profile_id: "main".to_owned(),
                paused_at: 5_000,
                reason: "IP drifted".to_owned(),
                expected_ip: Some("203.0.113.18".to_owned()),
                observed_ip: Some("203.0.113.89".to_owned()),
                expected_region: None,
                observed_region: None,
                recovery_pending: false,
                persist_error: None,
            },
        );

        struct TestFileExitSwapOps<'a> {
            cfg_path: std::path::PathBuf,
            pause_path: std::path::PathBuf,
            backup_pending: &'a AtomicBool,
            mem_cfg: FixedIpConfig,
            mem_pauses: BTreeMap<String, FixedIpLockPause>,
            fail_cfg_writes_after: Option<usize>,
            cfg_write_calls: usize,
            fail_pause_writes_after: Option<usize>,
            pause_write_calls: usize,
            core_called: bool,
            apply_core_result: std::result::Result<(), CoreApplyFailure>,
            resync_core_result: std::result::Result<(), String>,
        }

        impl ExitSwapTxOps for TestFileExitSwapOps<'_> {
            fn ensure_corrupt_pause_backup_ready(&mut self) -> std::result::Result<(), String> {
                ensure_corrupt_pause_backup_ready(&self.pause_path, self.backup_pending)
            }

            async fn write_config(&mut self, cfg: &FixedIpConfig) -> std::result::Result<(), String> {
                self.cfg_write_calls += 1;
                if self
                    .fail_cfg_writes_after
                    .is_some_and(|limit| self.cfg_write_calls > limit)
                {
                    return Err("simulated disk full writing fixed_ip.yaml".to_owned());
                }
                help::save_yaml(&self.cfg_path, cfg, None)
                    .await
                    .map_err(|e| e.to_string())
            }

            fn persist_pauses(
                &mut self,
                pauses: &BTreeMap<String, FixedIpLockPause>,
            ) -> std::result::Result<(), String> {
                self.pause_write_calls += 1;
                if self
                    .fail_pause_writes_after
                    .is_some_and(|limit| self.pause_write_calls > limit)
                {
                    return Err("simulated disk error restoring pause file".to_owned());
                }
                persist_lock_pauses_preserving_corrupt(&self.pause_path, pauses, self.backup_pending)
            }

            async fn apply_memory_state(
                &mut self,
                cfg: Option<&FixedIpConfig>,
                pauses: BTreeMap<String, FixedIpLockPause>,
            ) {
                if let Some(c) = cfg {
                    self.mem_cfg = c.clone();
                }
                self.mem_pauses = pauses;
            }

            async fn apply_core(&mut self) -> std::result::Result<(), CoreApplyFailure> {
                self.core_called = true;
                self.apply_core_result.clone()
            }

            async fn resync_core_after_rollback(&mut self) -> std::result::Result<(), String> {
                self.resync_core_result.clone()
            }
        }

        let cfg_path = dir.join("fixed_ip.yaml");
        let pause_path = dir.join("lock_pauses.json");
        help::save_yaml(&cfg_path, &prev_cfg, None).await?;
        persist_lock_pauses_to_path(&pause_path, &prev_pauses)?;

        // 1. Stale expected_paused_at is rejected before touching any file.
        let pending = AtomicBool::new(false);
        let mut ops = TestFileExitSwapOps {
            cfg_path: cfg_path.clone(),
            pause_path: pause_path.clone(),
            backup_pending: &pending,
            mem_cfg: prev_cfg.clone(),
            mem_pauses: prev_pauses.clone(),
            fail_cfg_writes_after: None,
            cfg_write_calls: 0,
            fail_pause_writes_after: None,
            pause_write_calls: 0,
            core_called: false,
            apply_core_result: Ok(()),
            resync_core_result: Ok(()),
        };
        let stale = execute_exit_swap_transaction("main", 4_999, &prev_cfg, &next_cfg, &prev_pauses, &mut ops).await;
        assert_eq!(stale.unwrap_err().code(), "FIXED_IP_LOCK_STALE_RESUME");
        assert_eq!(read_config(&cfg_path).await?, Some(prev_cfg.clone()));

        // 2. Corrupt backup failure leaves fixed_ip.yaml & corrupt path untouched and backup_pending=true.
        let dir_pause_path = dir.join("dir_as_pause.json");
        std::fs::create_dir_all(&dir_pause_path)?;
        let corrupt_pending = AtomicBool::new(true);
        let mut ops = TestFileExitSwapOps {
            cfg_path: cfg_path.clone(),
            pause_path: dir_pause_path,
            backup_pending: &corrupt_pending,
            mem_cfg: prev_cfg.clone(),
            mem_pauses: prev_pauses.clone(),
            fail_cfg_writes_after: None,
            cfg_write_calls: 0,
            fail_pause_writes_after: None,
            pause_write_calls: 0,
            core_called: false,
            apply_core_result: Ok(()),
            resync_core_result: Ok(()),
        };
        let corrupt_err =
            execute_exit_swap_transaction("main", 5_000, &prev_cfg, &next_cfg, &prev_pauses, &mut ops).await;
        assert_eq!(corrupt_err.unwrap_err().code(), "FIXED_IP_LOCK_PERSIST_FAILED");
        assert!(!ops.core_called);
        assert!(corrupt_pending.load(Ordering::Relaxed));
        assert_eq!(read_config(&cfg_path).await?, Some(prev_cfg.clone()));

        // 3. Pause file write failure rolls back fixed_ip.yaml and never unlocks core.
        let non_empty_pause_dir = dir.join("unwritable_pause.json");
        std::fs::create_dir_all(&non_empty_pause_dir)?;
        std::fs::write(non_empty_pause_dir.join("keep"), "x")?;
        let mut ops = TestFileExitSwapOps {
            cfg_path: cfg_path.clone(),
            pause_path: non_empty_pause_dir.clone(),
            backup_pending: &pending,
            mem_cfg: prev_cfg.clone(),
            mem_pauses: prev_pauses.clone(),
            fail_cfg_writes_after: None,
            cfg_write_calls: 0,
            fail_pause_writes_after: None,
            pause_write_calls: 0,
            core_called: false,
            apply_core_result: Ok(()),
            resync_core_result: Ok(()),
        };
        let persist_err =
            execute_exit_swap_transaction("main", 5_000, &prev_cfg, &next_cfg, &prev_pauses, &mut ops).await;
        assert_eq!(persist_err.unwrap_err().code(), "FIXED_IP_LOCK_PERSIST_FAILED");
        assert!(!ops.core_called);
        assert_eq!(
            read_config(&cfg_path).await?.and_then(|c| c.locked_exit_ip),
            Some("203.0.113.18".to_owned()),
            "fixed_ip.yaml must roll back to old baseline when pause persist fails"
        );

        // 3b. Double-fault: pause persist fails AND fixed_ip.yaml rollback also fails -> IncompleteRollback!
        let mut ops = TestFileExitSwapOps {
            cfg_path: cfg_path.clone(),
            pause_path: non_empty_pause_dir,
            backup_pending: &pending,
            mem_cfg: prev_cfg.clone(),
            mem_pauses: prev_pauses.clone(),
            fail_cfg_writes_after: Some(1),
            cfg_write_calls: 0,
            fail_pause_writes_after: None,
            pause_write_calls: 0,
            core_called: false,
            apply_core_result: Ok(()),
            resync_core_result: Ok(()),
        };
        let step3_double_fault =
            execute_exit_swap_transaction("main", 5_000, &prev_cfg, &next_cfg, &prev_pauses, &mut ops)
                .await
                .unwrap_err();
        assert_eq!(step3_double_fault.code(), "FIXED_IP_LOCK_ROLLBACK_INCOMPLETE");
        assert!(step3_double_fault.message().contains("配置恢复未完成"));
        assert!(!step3_double_fault.message().contains("完整回滚"));
        assert!(ops.mem_pauses.get("main").is_some_and(|p| p.recovery_pending));
        // Restore clean baseline on disk before step 4 tests.
        help::save_yaml(&cfg_path, &prev_cfg, None).await?;
        persist_lock_pauses_to_path(&pause_path, &prev_pauses)?;

        // 4. Clean core reload failure rolls back BOTH fixed_ip_lock_pauses.json and fixed_ip.yaml.
        let mut ops = TestFileExitSwapOps {
            cfg_path: cfg_path.clone(),
            pause_path: pause_path.clone(),
            backup_pending: &pending,
            mem_cfg: prev_cfg.clone(),
            mem_pauses: prev_pauses.clone(),
            fail_cfg_writes_after: None,
            cfg_write_calls: 0,
            fail_pause_writes_after: None,
            pause_write_calls: 0,
            core_called: false,
            apply_core_result: Err(CoreApplyFailure {
                message: "core rejected reload".to_owned(),
                needs_resync: true,
            }),
            resync_core_result: Ok(()),
        };
        let core_err =
            execute_exit_swap_transaction("main", 5_000, &prev_cfg, &next_cfg, &prev_pauses, &mut ops).await;
        assert_eq!(core_err.unwrap_err().code(), "FIXED_IP_LOCK_PAUSE_FAILED");
        assert_eq!(
            read_config(&cfg_path).await?.and_then(|c| c.locked_exit_ip),
            Some("203.0.113.18".to_owned())
        );
        let reloaded_pauses = load_lock_pauses_from_path(&pause_path)?;
        assert!(reloaded_pauses.contains_key("main"));

        // 4b. Double-fault: core reload fails AND rollback pause + cfg write fail -> IncompleteRollback!
        let mut ops = TestFileExitSwapOps {
            cfg_path: cfg_path.clone(),
            pause_path: pause_path.clone(),
            backup_pending: &pending,
            mem_cfg: prev_cfg.clone(),
            mem_pauses: prev_pauses.clone(),
            fail_cfg_writes_after: Some(1),
            cfg_write_calls: 0,
            fail_pause_writes_after: Some(1),
            pause_write_calls: 0,
            core_called: false,
            apply_core_result: Err(CoreApplyFailure {
                message: "core reload timeout".to_owned(),
                needs_resync: true,
            }),
            resync_core_result: Err("core rollback also timed out".to_owned()),
        };
        let step4_double_fault =
            execute_exit_swap_transaction("main", 5_000, &prev_cfg, &next_cfg, &prev_pauses, &mut ops)
                .await
                .unwrap_err();
        assert_eq!(step4_double_fault.code(), "FIXED_IP_LOCK_ROLLBACK_INCOMPLETE");
        assert!(step4_double_fault.message().contains("配置恢复未完成"));
        assert!(!step4_double_fault.message().contains("完整回滚"));
        assert!(ops.mem_pauses.get("main").is_some_and(|p| p.recovery_pending));
        // Restore clean baseline on disk before step 5 success test.
        help::save_yaml(&cfg_path, &prev_cfg, None).await?;
        persist_lock_pauses_to_path(&pause_path, &prev_pauses)?;

        // 5. Success atomically updates baseline and clears pause file.
        let mut ops = TestFileExitSwapOps {
            cfg_path: cfg_path.clone(),
            pause_path: pause_path.clone(),
            backup_pending: &pending,
            mem_cfg: prev_cfg.clone(),
            mem_pauses: prev_pauses.clone(),
            fail_cfg_writes_after: None,
            cfg_write_calls: 0,
            fail_pause_writes_after: None,
            pause_write_calls: 0,
            core_called: false,
            apply_core_result: Ok(()),
            resync_core_result: Ok(()),
        };
        let (committed_cfg, committed_pauses) =
            execute_exit_swap_transaction("main", 5_000, &prev_cfg, &next_cfg, &prev_pauses, &mut ops)
                .await
                .expect("atomic swap must succeed");
        assert_eq!(committed_cfg.locked_exit_ip.as_deref(), Some("203.0.113.89"));
        assert!(committed_pauses.is_empty());
        assert_eq!(
            read_config(&cfg_path).await?.and_then(|c| c.locked_exit_ip),
            Some("203.0.113.89".to_owned())
        );
        assert!(!pause_path.exists());

        let _ = std::fs::remove_dir_all(&dir);
        Ok(())
    }
}
