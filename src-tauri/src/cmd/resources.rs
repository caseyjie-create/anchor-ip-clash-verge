use super::CmdResult;
use crate::core::resources::{self, ResourceCatalogResponse};
use crate::core::telemetry::{self, TelemetryStatus};

#[tauri::command]
#[specta::specta]
pub async fn get_resource_catalog(force_refresh: Option<bool>) -> CmdResult<ResourceCatalogResponse> {
    Ok(resources::get_resource_catalog(force_refresh.unwrap_or(false)).await)
}

#[tauri::command]
#[specta::specta]
pub async fn track_resource_event(
    event_type: String,
    target_id: String,
    category_id: Option<String>,
) -> CmdResult<()> {
    telemetry::track_resource_event(event_type, target_id, category_id.unwrap_or_default());
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn get_telemetry_status() -> CmdResult<TelemetryStatus> {
    Ok(telemetry::get_telemetry_status().await)
}
