use crate::config::Config;
use crate::core::manager::RunningMode;
use crate::core::notify::notification::{FrontendEvent, NotificationSystem};
use crate::core::{CoreManager, handle, presets, resources};
use clash_verge_logging::{Type, logging};
use std::sync::LazyLock;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Duration;
use tokio::sync::Mutex;

const STARTUP_DELAY: Duration = Duration::from_secs(3);
const SYNC_INTERVAL: Duration = Duration::from_secs(10 * 60);
const FOCUS_SYNC_MIN_INTERVAL_SECS: i64 = 180;

static SYNC_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));
static LAST_SYNC_UNIX: AtomicI64 = AtomicI64::new(0);

fn emit_frontend_event(event: FrontendEvent<'_>) {
    if let Some(app_handle) = crate::APP_HANDLE.get() {
        NotificationSystem::send_event(app_handle.clone(), event);
    }
}

/// Re-renders and hot-reloads Mihomo rules if any Fixed IP chain is active and the core is running.
pub(super) async fn reload_fixed_ip_rules_if_active() -> bool {
    let has_ready_chain = Config::fixed_ip().await.latest_arc().has_any_ready_chain();
    let core_running = !matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning);

    if !has_ready_chain {
        return true;
    }
    if !core_running {
        return false;
    }

    match CoreManager::global().update_config_forced().await {
        Ok(outcome) if outcome.is_valid() => {
            handle::Handle::refresh_clash();
            logging!(
                info,
                Type::Config,
                "hot-reloaded Mihomo rules with updated cloud presets"
            );
            true
        }
        Ok(outcome) => {
            logging!(
                warn,
                Type::Config,
                "Mihomo rejected hot-reloaded cloud preset rules: {outcome}"
            );
            false
        }
        Err(err) => {
            logging!(
                warn,
                Type::Config,
                "failed to hot-reload Mihomo rules after cloud preset update: {err}"
            );
            false
        }
    }
}

/// Checks remote `resources.json` and `presets.json` using `If-None-Match` (`ETag`).
/// Emits push events to the UI when content actually changed, and hot-reloads
/// Mihomo rules automatically when cloud preset domains change for active Fixed IP chains.
pub async fn sync_all_now() {
    let Ok(_guard) = SYNC_LOCK.try_lock() else {
        return;
    };

    let (resources_updated, presets_result) =
        tokio::join!(resources::sync_if_changed(), presets::get_preset_catalog(true));

    let presets_checked = presets_result.as_ref().is_ok_and(|(resp, _)| resp.checked_remote);
    if resources_updated || presets_checked {
        LAST_SYNC_UNIX.store(chrono::Utc::now().timestamp(), Ordering::Relaxed);
    }

    if resources_updated {
        logging!(info, Type::Network, "cloud resources catalog hot-updated; notifying UI");
        emit_frontend_event(FrontendEvent::ResourcesUpdated);
    }

    match presets_result {
        Ok((_, true)) => emit_frontend_event(FrontendEvent::PresetsUpdated),
        Ok((_, false)) => {}
        Err(error) => logging!(warn, Type::File, "failed to update preset catalog: {error}"),
    }
}

/// Starts the background ETag polling loop for automatic ad/resource and rule hot-updates.
pub fn start_background_sync() {
    tokio::spawn(async move {
        tokio::time::sleep(STARTUP_DELAY).await;
        sync_all_now().await;

        let mut ticker = tokio::time::interval(SYNC_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        ticker.tick().await;
        loop {
            ticker.tick().await;
            sync_all_now().await;
        }
    });
}

/// Triggers an opportunistic ETag sync when the user focuses the window (throttled to 3 min).
pub fn trigger_focus_sync() {
    let now = chrono::Utc::now().timestamp();
    let last = LAST_SYNC_UNIX.load(Ordering::Relaxed);
    if now.saturating_sub(last) < FOCUS_SYNC_MIN_INTERVAL_SECS {
        return;
    }
    tokio::spawn(async move {
        sync_all_now().await;
    });
}
