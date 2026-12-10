//! Factory Droid provider commands
//!
//! Droid uses additive mode: custom models live in `~/.factory/settings.json`
//! (`customModels`). These commands mirror the ZCode / OpenCode import commands.

use crate::store::AppState;
use tauri::State;

/// Import custom models from Droid's settings.json into the database.
#[tauri::command]
pub fn import_droid_providers_from_live(state: State<'_, AppState>) -> Result<usize, String> {
    crate::services::provider::import_droid_providers_from_live(state.inner())
        .map_err(|e| e.to_string())
}

/// Provider ids (Droid model ids without `custom:`) present in settings.json.
#[tauri::command]
pub fn get_droid_live_provider_ids() -> Result<Vec<String>, String> {
    crate::droid_config::get_providers()
        .map(|providers| providers.keys().cloned().collect())
        .map_err(|e| e.to_string())
}
