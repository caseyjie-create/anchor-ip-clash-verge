use crate::{config::Config, core::lightweight};

use super::CmdResult;

#[tauri::command]
#[specta::specta]
pub async fn entry_lightweight_mode() -> CmdResult {
    let entered = lightweight::entry_lightweight_mode_interactive().await;
    if !entered && Config::fixed_ip().await.latest_arc().has_active_exit_lock() {
        return Err(super::coded_error(
            "LIGHTWEIGHT_BLOCKED_BY_EXIT_LOCK",
            "固定 IP 锁定保护运行中：已跳过轻量模式以保持 5 分钟后台出口复检（点击关闭 × 可隐藏窗口至托盘）",
        ));
    }
    Ok(())
}
