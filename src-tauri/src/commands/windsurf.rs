use serde::Serialize;
use serde_json::json;
use tauri::{AppHandle, Manager, State};

use crate::app_config::AppType;
use crate::provider::Provider;
use crate::store::AppState;
use crate::windsurf::account::{
    self, new_account_from_auth1_refresh, new_account_from_devin_code, new_token_account,
    WindsurfAccount, WindsurfAccountSummary,
};
use crate::windsurf::{byok, devin_oauth, local_import, paths, process};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindsurfSwitchResult {
    pub account_id: String,
    pub restarted: bool,
    pub process_id: Option<u32>,
    pub warning: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindsurfStatus {
    pub current_account_id: Option<String>,
    pub running: bool,
    pub app_path: Option<String>,
    pub user_data_dir: String,
    pub state_db_path: String,
    pub mcp_config_path: Option<String>,
    pub rules_path: String,
}

#[tauri::command]
pub fn list_windsurf_accounts() -> Result<Vec<WindsurfAccountSummary>, String> {
    account::list_account_summaries().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn import_windsurf_from_local(
    state: State<'_, AppState>,
) -> Result<WindsurfAccountSummary, String> {
    let account = local_import::import_local_account().map_err(|error| error.to_string())?;
    save_provider_pointer(state.inner(), &account).map_err(|error| error.to_string())?;
    state
        .db
        .set_current_provider(&AppType::Windsurf, &account.id)
        .map_err(|error| error.to_string())?;
    crate::settings::set_current_provider(&AppType::Windsurf, Some(&account.id))
        .map_err(|error| error.to_string())?;
    Ok(account.summary())
}

#[tauri::command]
pub async fn add_windsurf_account_with_token(
    state: State<'_, AppState>,
    token: String,
    label: Option<String>,
) -> Result<WindsurfAccountSummary, String> {
    let trimmed = token.trim().to_string();
    let account = if trimmed.starts_with("auth1_") {
        let refresh = devin_oauth::full_refresh_from_auth1(&trimmed).await?;
        // Best-effort quota enrichment; failures should not block login.
        let mut refresh = refresh;
        if refresh.user_status.is_none() {
            match devin_oauth::fetch_user_status(&refresh.ide_token).await {
                Ok(status) => refresh.user_status = Some(status),
                Err(error) => {
                    log::warn!("Windsurf GetUserStatus failed after auth1 refresh: {error}")
                }
            }
        }
        new_account_from_auth1_refresh(None, label, &refresh.auth1_token, &refresh)
    } else {
        new_token_account(trimmed, label).map_err(|error| error.to_string())?
    };
    let account = account::upsert_account(account).map_err(|error| error.to_string())?;
    save_provider_pointer(state.inner(), &account).map_err(|error| error.to_string())?;
    Ok(account.summary())
}

#[tauri::command]
pub async fn add_windsurf_account_with_password(
    state: State<'_, AppState>,
    email: String,
    password: String,
    label: Option<String>,
) -> Result<WindsurfAccountSummary, String> {
    let login = devin_oauth::login_with_password(&email, &password).await?;
    let mut refresh = devin_oauth::full_refresh_from_auth1(&login.auth1_token).await?;
    if refresh.user_status.is_none() {
        match devin_oauth::fetch_user_status(&refresh.ide_token).await {
            Ok(status) => refresh.user_status = Some(status),
            Err(error) => log::warn!("Windsurf GetUserStatus failed after password login: {error}"),
        }
    }
    let email = login
        .email
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| email.trim().to_string());
    let account =
        new_account_from_auth1_refresh(Some(email), label, &refresh.auth1_token, &refresh);
    let account = account::upsert_account(account).map_err(|error| error.to_string())?;
    save_provider_pointer(state.inner(), &account).map_err(|error| error.to_string())?;
    Ok(account.summary())
}

#[tauri::command]
pub async fn add_windsurf_account_with_devin_code(
    state: State<'_, AppState>,
    code: String,
    label: Option<String>,
) -> Result<WindsurfAccountSummary, String> {
    let authorization = devin_oauth::exchange_devin_code(&code).await?;
    let account = new_account_from_devin_code(&authorization, label);
    let account = account::upsert_account(account).map_err(|error| error.to_string())?;
    save_provider_pointer(state.inner(), &account).map_err(|error| error.to_string())?;
    Ok(account.summary())
}

#[tauri::command]
pub fn delete_windsurf_account(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<bool, String> {
    let current = crate::mode::current::provider_for(
        state.db.as_ref(),
        &AppType::Windsurf,
        crate::mode::current::Purpose::Direct,
    )
    .map_err(|error| error.to_string())?;
    state
        .db
        .delete_provider(&AppType::Windsurf, &account_id)
        .map_err(|error| error.to_string())?;
    let deleted = account::delete_account(&account_id).map_err(|error| error.to_string())?;
    if current.as_deref() == Some(account_id.as_str()) {
        crate::settings::set_current_provider(&AppType::Windsurf, None)
            .map_err(|error| error.to_string())?;
    }
    Ok(deleted)
}

#[tauri::command]
pub async fn switch_windsurf_account(
    app: AppHandle,
    account_id: String,
) -> Result<WindsurfSwitchResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app
            .try_state::<AppState>()
            .ok_or_else(|| "Application state is unavailable".to_string())?;
        let prepared = crate::windsurf::switch::prepare_switch(state.inner(), &account_id, true)
            .map_err(|error| error.to_string())?;
        switch_with_restart(
            prepared.account_id(),
            prepared.was_running(),
            || {
                prepared
                    .close(state.inner())
                    .map_err(|error| error.to_string())
            },
            || {
                prepared
                    .commit(state.inner())
                    .map(|_| ())
                    .map_err(|error| error.to_string())
            },
            || prepared.start().map_err(|error| error.to_string()),
        )
    })
    .await
    .map_err(|error| format!("Windsurf switch task failed: {error}"))?
}

fn switch_with_restart(
    account_id: &str,
    was_running: bool,
    close: impl FnOnce() -> Result<(), String>,
    write: impl FnOnce() -> Result<(), String>,
    mut start: impl FnMut() -> Result<u32, String>,
) -> Result<WindsurfSwitchResult, String> {
    // Always rescan and confirm shutdown, even if the earlier snapshot was empty.
    close()?;
    if let Err(error) = write() {
        if was_running {
            if let Err(restart_error) = start() {
                log::warn!("Windsurf recovery launch failed after switch failure: {restart_error}");
                return Err(format!(
                    "{error}; Windsurf could not be restarted after the failed switch: \
                     {restart_error}"
                ));
            }
        }
        return Err(error);
    }

    match start() {
        Ok(process_id) => Ok(WindsurfSwitchResult {
            account_id: account_id.to_string(),
            restarted: true,
            process_id: Some(process_id),
            warning: None,
        }),
        Err(error) => Ok(WindsurfSwitchResult {
            account_id: account_id.to_string(),
            restarted: false,
            process_id: None,
            warning: Some(error),
        }),
    }
}

#[tauri::command]
pub fn detect_windsurf_app_path(force: Option<bool>) -> Result<Option<String>, String> {
    process::detect_and_save_launch_path(force.unwrap_or(false))
        .map(|path| path.map(|path| path.to_string_lossy().to_string()))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_windsurf_app_path(path: Option<String>) -> Result<(), String> {
    if let Some(path) = path
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        let candidate = std::path::Path::new(path);
        if !process::is_valid_launch_path(candidate) {
            return Err(
                "Selected path is not a Windsurf/Devin executable or app bundle".to_string(),
            );
        }
    }
    crate::settings::set_windsurf_app_path(path.as_deref()).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_windsurf_user_data_dir(path: Option<String>) -> Result<(), String> {
    crate::settings::set_windsurf_user_data_dir(path.as_deref()).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_windsurf_status(state: State<'_, AppState>) -> Result<WindsurfStatus, String> {
    let user_data_dir = paths::user_data_dir().map_err(|error| error.to_string())?;
    let state_db_path = paths::state_db_path().map_err(|error| error.to_string())?;
    let rules_path = paths::rules_path().map_err(|error| error.to_string())?;
    let mcp_config_path = crate::mcp::get_windsurf_mcp_config_path()
        .ok()
        .map(|path| path.to_string_lossy().to_string());
    let current_account_id = crate::mode::current::provider_for(
        state.db.as_ref(),
        &AppType::Windsurf,
        crate::mode::current::Purpose::InUse,
    )
    .map_err(|error| error.to_string())?;

    Ok(WindsurfStatus {
        current_account_id,
        running: process::is_running(),
        app_path: crate::settings::get_windsurf_app_path()
            .map(|path| path.to_string_lossy().to_string()),
        user_data_dir: user_data_dir.to_string_lossy().to_string(),
        state_db_path: state_db_path.to_string_lossy().to_string(),
        mcp_config_path,
        rules_path: rules_path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub fn get_windsurf_byok_status() -> Result<byok::ByokStatus, String> {
    byok::status().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn get_windsurf_byok_edit_document(
    expected_path: String,
) -> Result<byok::ByokEditDocument, String> {
    byok::edit_document(&expected_path).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_windsurf_byok_edit(
    expected_path: String,
    expected_revision: String,
    text: String,
) -> Result<(), String> {
    byok::save_edit(&expected_path, &expected_revision, &text).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn sync_windsurf_byok(expected_path: String) -> Result<(), String> {
    byok::snapshot(&expected_path).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn restore_windsurf_byok(expected_path: String) -> Result<(), String> {
    byok::restore(&expected_path).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn set_windsurf_byok_enabled(expected_path: String, enabled: bool) -> Result<(), String> {
    byok::set_enabled(&expected_path, enabled).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_windsurf_byok_config(app: AppHandle, expected_path: String) -> Result<(), String> {
    let path = byok::config_path_checked(&expected_path).map_err(|error| error.to_string())?;
    match std::fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() => crate::host_open::open_path(&app, &path),
        Ok(_) => Err(format!("Not a regular file: {}", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            Err(byok::missing_config(&path).to_string())
        }
        Err(error) => Err(crate::error::AppError::io(&path, error).to_string()),
    }
}

fn save_provider_pointer(
    state: &AppState,
    account: &WindsurfAccount,
) -> Result<(), crate::error::AppError> {
    let summary = account.summary();
    let mut provider = Provider::with_id(
        account.id.clone(),
        summary.label,
        json!({
            "accountId": account.id,
            "tokenType": summary.token_type,
            "email": summary.email,
            "maskedToken": summary.masked_token,
        }),
        None,
    );
    provider.category = Some("windsurf-account".to_string());
    provider.icon = Some("windsurf".to_string());
    state.db.save_provider(&AppType::Windsurf, &provider)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn switch_closes_before_writing_even_if_initially_not_running() {
        let events = RefCell::new(Vec::new());
        let result = switch_with_restart(
            "account-b",
            false,
            || {
                events.borrow_mut().push("close");
                Ok(())
            },
            || {
                events.borrow_mut().push("write");
                Ok(())
            },
            || {
                events.borrow_mut().push("start");
                Ok(42)
            },
        )
        .expect("switch succeeds");

        assert_eq!(*events.borrow(), vec!["close", "write", "start"]);
        assert_eq!(result.account_id, "account-b");
        assert!(result.restarted);
        assert_eq!(result.process_id, Some(42));
        assert!(result.warning.is_none());
    }

    #[test]
    fn close_failure_never_writes_or_starts() {
        let error = switch_with_restart(
            "account-b",
            true,
            || Err("still running".to_string()),
            || panic!("must not write while the old process is running"),
            || panic!("must not launch a second instance"),
        )
        .expect_err("close must fail");
        assert_eq!(error, "still running");
    }

    #[test]
    fn write_failure_recovers_previously_running_app_without_claiming_success() {
        let events = RefCell::new(Vec::new());
        let error = switch_with_restart(
            "account-b",
            true,
            || Ok(()),
            || Err("write failed".to_string()),
            || {
                events.borrow_mut().push("recover");
                Ok(42)
            },
        )
        .expect_err("write failure is not a completed switch");
        assert_eq!(error, "write failed");
        assert_eq!(*events.borrow(), vec!["recover"]);
    }

    #[test]
    fn reports_recovery_failure_alongside_write_error() {
        let error = switch_with_restart(
            "account-b",
            true,
            || Ok(()),
            || Err("write failed".to_string()),
            || Err("launch failed".to_string()),
        )
        .expect_err("write and recovery fail");
        assert!(error.contains("write failed"));
        assert!(error.contains("launch failed"));
    }

    #[test]
    fn write_failure_does_not_start_previously_stopped_app() {
        let error = switch_with_restart(
            "account-b",
            false,
            || Ok(()),
            || Err("write failed".to_string()),
            || panic!("previously stopped app should stay stopped"),
        )
        .expect_err("write fails");
        assert_eq!(error, "write failed");
    }

    #[test]
    fn launch_failure_after_write_is_partial_success() {
        let result = switch_with_restart(
            "account-b",
            true,
            || Ok(()),
            || Ok(()),
            || Err("no matching app process".to_string()),
        )
        .expect("auth was written");
        assert!(!result.restarted);
        assert!(result.process_id.is_none());
        assert_eq!(result.warning.as_deref(), Some("no matching app process"));
    }
}
