use super::CmdResult;
use crate::core::recovery;
use crate::{cmd::StringifyErr as _, feat};
use clash_verge_config_render::FixedIpConfig;
use feat::LocalBackupFile;
use tristr::alias::String;

#[tauri::command]
#[specta::specta]
pub async fn recovery_status() -> CmdResult<recovery::RecoveryStatus> {
    recovery::status().await.stringify_err()
}

#[tauri::command]
#[specta::specta]
pub async fn restore_fixed_snapshot(previous: bool, version: std::string::String) -> CmdResult<FixedIpConfig> {
    let lock = crate::config::Config::lock_config_write().await;
    let Some((point, digest)) = recovery::fixed_snapshot(previous).await.stringify_err()? else {
        return Err("恢复点已不存在".into());
    };
    if version != digest {
        return Err("恢复点已变化，请重新打开恢复中心".into());
    }
    super::fixed_ip::apply_fixed_ip_locked(point, true, &lock).await
}

#[tauri::command]
#[specta::specta]
pub async fn reset_unreadable_fixed_ip() -> CmdResult<FixedIpConfig> {
    let lock = crate::config::Config::lock_config_write().await;
    if !crate::config::fixed_ip::needs_recovery() {
        return Err("当前专线文件无需重建".into());
    }
    super::fixed_ip::apply_fixed_ip_locked(FixedIpConfig::default(), true, &lock).await
}

#[tauri::command]
#[specta::specta]
pub async fn restore_subscription_snapshot(uid: std::string::String, version: std::string::String) -> CmdResult<()> {
    recovery::rollback_subscription(&uid, &version).await.stringify_err()
}

#[tauri::command]
#[specta::specta]
pub async fn export_transfer(passphrase: std::string::String) -> CmdResult<std::string::String> {
    recovery::export_transfer(passphrase).await.stringify_err()
}

#[tauri::command]
#[specta::specta]
pub async fn restore_transfer_lines(
    bundle: std::string::String,
    passphrase: std::string::String,
) -> CmdResult<FixedIpConfig> {
    let lines = recovery::transfer_config(bundle, passphrase).await.stringify_err()?;
    super::fixed_ip::apply_fixed_ip_config(lines, true).await
}

#[tauri::command]
#[specta::specta]
pub async fn restore_transfer_subscriptions(
    bundle: std::string::String,
    passphrase: std::string::String,
) -> CmdResult<crate::config::migration::MigrationReport> {
    let before = crate::config::Config::profiles().await.data_arc().current.clone();
    let report = Box::pin(recovery::transfer_subscriptions(bundle, passphrase))
        .await
        .stringify_err()?;
    if report.imported != 0 {
        let _ = crate::core::Timer::global().refresh().await;
        crate::core::notify::announce(crate::core::notify::Refresh::Profiles);
        if before != crate::config::Config::profiles().await.data_arc().current
            && crate::core::CoreManager::global()
                .update_config_checked()
                .await
                .is_err()
        {
            return Err("已添加订阅，但内核未能载入。请到订阅页面检查并重新启用。".into());
        }
    }
    Ok(report)
}

#[tauri::command]
#[specta::specta]
pub async fn create_local_backup() -> CmdResult<()> {
    feat::create_local_backup().await.stringify_err()
}

#[tauri::command]
#[specta::specta]
pub async fn list_local_backup() -> CmdResult<Vec<LocalBackupFile>> {
    feat::list_local_backup().await.stringify_err()
}

#[tauri::command]
#[specta::specta]
pub async fn delete_local_backup(filename: std::string::String) -> CmdResult<()> {
    let filename: String = filename.into();
    feat::delete_local_backup(filename).await.stringify_err()
}

#[tauri::command]
#[specta::specta]
pub async fn restore_local_backup(filename: std::string::String) -> CmdResult<()> {
    let filename: String = filename.into();
    feat::restore_local_backup(filename)
        .await
        .map_err(|error| super::proxy_aware_error(&error))
}

#[tauri::command]
#[specta::specta]
pub async fn import_local_backup(source: std::string::String) -> CmdResult<std::string::String> {
    let source: String = source.into();
    feat::import_local_backup(source).await.map(Into::into).stringify_err()
}

#[tauri::command]
#[specta::specta]
pub async fn export_local_backup(filename: std::string::String, destination: std::string::String) -> CmdResult<()> {
    let filename: String = filename.into();
    let destination: String = destination.into();
    feat::export_local_backup(filename, destination).await.stringify_err()
}
