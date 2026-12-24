//! Google AI Ultra family-group usage reporting commands.

use crate::services::agy_family::{
    self, AgyFamilyAlert, AgyFamilyAlertEvent, AgyFamilyConfig, AgyFamilyQuotaResetReport,
    AgyFamilyStatus, AgyFamilySyncReport, FamilySummary,
};
use crate::store::AppState;
use tauri::State;

async fn run_db_query<T, F>(
    state: &State<'_, AppState>,
    query: F,
) -> Result<T, crate::error::AppError>
where
    T: Send + 'static,
    F: FnOnce(&crate::database::Database) -> Result<T, crate::error::AppError> + Send + 'static,
{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || query(&db))
        .await
        .map_err(|error| {
            crate::error::AppError::Message(format!("family query task failed: {error}"))
        })?
}

#[tauri::command]
pub async fn get_agy_family_status(state: State<'_, AppState>) -> Result<AgyFamilyStatus, String> {
    run_db_query(&state, |db| {
        let config = agy_family::load_config(db)?;
        let quota_state = agy_family::load_state(db)?;
        let current_live_account =
            crate::services::agy_account::current_live_account_key_blocking();
        let (problem, unattributed_count, unattributed_cost_usd) =
            agy_family::family_problem_state(db, &config, current_live_account.as_deref())?;
        Ok(AgyFamilyStatus {
            config,
            last_report_at: quota_state.last_report_at,
            last_report_error: quota_state.last_report_error,
            last_quota_sample_at: quota_state.last_quota_sample_at,
            current_live_account,
            known_local_accounts: agy_family::known_local_agy_accounts(db),
            problem,
            unattributed_count,
            unattributed_cost_usd,
        })
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn save_agy_family_config(
    state: State<'_, AppState>,
    config: AgyFamilyConfig,
) -> Result<AgyFamilyConfig, String> {
    run_db_query(&state, move |db| agy_family::save_config(db, &config))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn sync_agy_family_now(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    force_quota_sample: Option<bool>,
) -> Result<AgyFamilySyncReport, String> {
    let config = run_db_query(&state, agy_family::load_config)
        .await
        .map_err(|error| error.to_string())?;
    if let Some(reason) = config.incomplete_reason() {
        return Err(format!("family reporting is not configured: {reason}"));
    }
    agy_family::report_and_check_alerts(
        state.db.clone(),
        Some(app),
        force_quota_sample.unwrap_or(false),
        true,
    )
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn reset_agy_family_quota(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<AgyFamilyQuotaResetReport, String> {
    agy_family::reset_quota_to_current_cycle(state.db.clone(), Some(app))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn fetch_agy_family_summary(
    state: State<'_, AppState>,
    account_key: Option<String>,
    range: Option<String>,
    scope: Option<String>,
    start_at: Option<i64>,
    end_at: Option<i64>,
) -> Result<FamilySummary, String> {
    agy_family::fetch_summary(
        &state.db,
        account_key,
        range.as_deref().unwrap_or("current_week"),
        scope.as_deref(),
        start_at,
        end_at,
    )
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn test_agy_family_connection(
    server_url: String,
    api_key: String,
) -> Result<String, String> {
    agy_family::test_connection(&server_url, &api_key)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn emit_test_agy_family_alert(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let config = run_db_query(&state, agy_family::load_config)
        .await
        .map_err(|error| error.to_string())?;
    let account_key = config
        .tracked_accounts
        .first()
        .cloned()
        .unwrap_or_else(|| "example@gmail.com".to_string());
    let now = chrono::Utc::now().timestamp();
    let alert = AgyFamilyAlert {
        key: format!("{account_key}:test"),
        kind: "low_quota".to_string(),
        title: "测试弹窗提醒".to_string(),
        message: "这是一条测试提醒：家庭组额度低于阈值时会以同样方式弹出。".to_string(),
        severity: "warning".to_string(),
        current_value: 18.0,
        threshold: config.low_quota_remaining_pct.unwrap_or(20.0),
        account_key: account_key.clone(),
        tier_name: Some("agy_gemini_five_hour".to_string()),
    };
    agy_family::deliver_alert_event(
        &app,
        AgyFamilyAlertEvent {
            account_key,
            member_name: config.member_name,
            triggered_at: now,
            alerts: vec![alert],
        },
    );
    Ok(())
}

#[tauri::command]
pub fn take_pending_agy_family_alerts() -> Vec<AgyFamilyAlertEvent> {
    agy_family::take_pending_alerts()
}
