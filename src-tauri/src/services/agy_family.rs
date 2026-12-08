//! Google AI Ultra family-group usage reporting for Antigravity accounts.
//!
//! Only explicitly tracked `_agy_account:<key>` rows leave this device. Reports contain
//! aggregate per-session counters and quota percentages, never prompts or session content.

use crate::database::{lock_conn, Database};
use crate::error::AppError;
use crate::services::{agy_account, subscription::SubscriptionQuota};
use rusqlite::params;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tauri::{Emitter, Manager};

const CONFIG_KEY: &str = "agy_family_config_v1";
const STATE_KEY: &str = "agy_family_quota_state_v1";
const LOOKBACK_DAYS: i64 = 35;
const MAX_SLICES_PER_ACCOUNT: i64 = 1000;
const MAX_HOURLY_BUCKETS_PER_ACCOUNT: i64 = 500;
const MAX_REPORTED_HOURLY_KEYS_PER_ACCOUNT: usize = 2000;
const MAX_REPORTED_SLICE_KEYS_PER_ACCOUNT: usize = 2000;
const QUOTA_SAMPLE_STALE_SECS: i64 = 15 * 60;
const HTTP_TIMEOUT_SECS: u64 = 15;
pub const EVENT_AGY_FAMILY_ALERT: &str = "agy-family-alert";
static REPORT_MUTEX: LazyLock<tokio::sync::Mutex<()>> =
    LazyLock::new(|| tokio::sync::Mutex::new(()));
static PENDING_ALERTS: LazyLock<std::sync::Mutex<Vec<AgyFamilyAlertEvent>>> =
    LazyLock::new(|| std::sync::Mutex::new(Vec::new()));

fn now_secs() -> i64 {
    chrono::Utc::now().timestamp()
}

fn utc_date_secs(secs: i64) -> String {
    chrono::DateTime::from_timestamp(secs, 0)
        .unwrap_or_else(chrono::Utc::now)
        .format("%Y-%m-%d")
        .to_string()
}

fn normalize_key(raw: &str) -> Option<String> {
    let raw = agy_account::parse_agy_account_provider_id(raw).unwrap_or(raw);
    agy_account::normalize_account_key(raw)
}

fn normalize_member_id(raw: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in raw.trim().to_ascii_lowercase().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    out.trim_matches('-').chars().take(80).collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgyFamilyConfig {
    pub enabled: bool,
    pub server_url: String,
    pub api_key: String,
    pub member_id: String,
    pub member_name: String,
    pub tracked_accounts: Vec<String>,
    pub report_interval_secs: u64,
    pub sample_quota_on_sync: bool,
    pub alerts_enabled: bool,
    pub daily_cost_limit_usd: Option<f64>,
    pub weekly_cost_limit_usd: Option<f64>,
    pub daily_token_limit: Option<u64>,
    pub share_pct_limit: Option<f64>,
    pub weekly_quota_pct_limit: Option<f64>,
    pub low_quota_remaining_pct: Option<f64>,
    pub alert_cooldown_mins: u64,
}

impl Default for AgyFamilyConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            server_url: String::new(),
            api_key: String::new(),
            member_id: String::new(),
            member_name: String::new(),
            tracked_accounts: Vec::new(),
            report_interval_secs: 300,
            sample_quota_on_sync: true,
            alerts_enabled: true,
            daily_cost_limit_usd: None,
            weekly_cost_limit_usd: None,
            daily_token_limit: None,
            share_pct_limit: None,
            weekly_quota_pct_limit: Some(20.0),
            low_quota_remaining_pct: Some(20.0),
            alert_cooldown_mins: 30,
        }
    }
}

impl AgyFamilyConfig {
    pub fn normalized(mut self) -> Self {
        self.server_url = self.server_url.trim().trim_end_matches('/').to_string();
        self.api_key = self.api_key.trim().to_string();
        self.member_name = self.member_name.trim().chars().take(120).collect();
        self.member_id = normalize_member_id(&self.member_id);
        if self.member_id.is_empty() && !self.member_name.is_empty() {
            self.member_id = normalize_member_id(&self.member_name);
        }
        if self.member_name.is_empty() {
            self.member_name = self.member_id.clone();
        }
        let mut seen = HashSet::new();
        self.tracked_accounts = self
            .tracked_accounts
            .iter()
            .filter_map(|account| normalize_key(account))
            .filter(|account| seen.insert(account.clone()))
            .collect();
        self.tracked_accounts.sort();
        self.report_interval_secs = self.report_interval_secs.clamp(60, 86400);
        self.weekly_quota_pct_limit = self
            .weekly_quota_pct_limit
            .map(|limit| limit.clamp(0.0, 100.0));
        self.alert_cooldown_mins = self.alert_cooldown_mins.clamp(1, 1440);
        self
    }

    pub fn incomplete_reason(&self) -> Option<&'static str> {
        if !self.enabled {
            return Some("family reporting is disabled");
        }
        if self.server_url.is_empty() {
            return Some("family server URL is empty");
        }
        if self.member_id.is_empty() {
            return Some("family member ID is empty");
        }
        if self.tracked_accounts.is_empty() {
            return Some("no Antigravity accounts are tracked");
        }
        None
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TierBaseline {
    pub utilization: f64,
    pub resets_at: Option<String>,
    pub sampled_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgyFamilyQuotaState {
    pub baselines: HashMap<String, HashMap<String, TierBaseline>>,
    pub session_tokens_seen: HashMap<String, u64>,
    pub session_quota_deltas: HashMap<String, HashMap<String, f64>>,
    pub last_alert_fired_at: HashMap<String, i64>,
    #[serde(default)]
    pub last_reported_slices: HashMap<String, String>,
    #[serde(default)]
    pub last_reported_hourly: HashMap<String, String>,
    pub last_report_at: Option<i64>,
    pub last_report_error: Option<String>,
    pub last_quota_sample_at: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyUsageSlice {
    pub date_utc: String,
    pub session_id: String,
    pub model: String,
    pub request_count: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    pub total_cost_usd: f64,
    pub quota_delta_5h_pct: f64,
    pub quota_delta_weekly_pct: f64,
    pub quota_deltas: HashMap<String, f64>,
    pub first_seen_at: i64,
    pub last_seen_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyHourlyBucket {
    pub bucket_start: i64,
    pub request_count: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    pub total_cost_usd: f64,
    pub session_count: u64,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TimelineMemberUsage {
    pub member_id: String,
    pub member_name: String,
    pub request_count: u64,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub session_count: u64,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SummaryTimelineBucket {
    pub bucket_start: i64,
    pub bucket_end: i64,
    pub request_count: u64,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub members: Vec<TimelineMemberUsage>,
    pub source: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RangeQuotaDeltaTier {
    pub tier_name: String,
    pub start_used_pct: f64,
    pub end_used_pct: f64,
    pub delta_pct: f64,
    pub resets_at: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyQuotaTier {
    pub name: String,
    pub utilization: f64,
    pub remaining_pct: f64,
    pub resets_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyQuotaSnapshot {
    pub captured_at: i64,
    pub tiers: Vec<FamilyQuotaTier>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FamilyReportPayload {
    pub member_id: String,
    pub member_name: String,
    pub account_key: String,
    pub slices: Vec<FamilyUsageSlice>,
    pub hourly_buckets: Vec<FamilyHourlyBucket>,
    pub quota_snapshot: Option<FamilyQuotaSnapshot>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyTotals {
    pub request_count: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub quota_delta_5h_pct: f64,
    pub quota_delta_weekly_pct: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MemberWeeklyQuotaTier {
    pub tier_name: String,
    pub account_used_pct: f64,
    pub baseline_used_pct: Option<f64>,
    pub tracked_used_pct: Option<f64>,
    pub member_used_pct: f64,
    pub member_share_pct: f64,
    pub resets_at: Option<String>,
    pub window_start: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyMember {
    pub member_id: String,
    pub member_name: String,
    pub request_count: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub cost_share_pct: f64,
    pub token_share_pct: f64,
    pub quota_delta_5h_pct: f64,
    pub quota_delta_weekly_pct: f64,
    pub session_count: u64,
    pub last_seen_at: i64,
    pub weekly_quota_tiers: Vec<MemberWeeklyQuotaTier>,
    pub max_weekly_quota_used_pct: f64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilySession {
    pub session_id: String,
    pub member_id: String,
    pub member_name: String,
    pub model: String,
    pub request_count: u64,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub quota_delta_5h_pct: f64,
    pub quota_delta_weekly_pct: f64,
    pub quota_deltas: HashMap<String, f64>,
    pub last_seen_at: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyLatestQuota {
    pub captured_at: i64,
    pub reported_by: String,
    pub min_remaining_pct: Option<f64>,
    pub tiers: Vec<FamilyQuotaTier>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilySummary {
    pub family_name: String,
    pub window_start: Option<i64>,
    pub window_end: Option<i64>,
    pub account_key: String,
    pub accounts: Vec<String>,
    pub range: String,
    pub generated_at: i64,
    pub family_total: FamilyTotals,
    pub members: Vec<FamilyMember>,
    pub my_usage: Option<FamilyMember>,
    pub sessions: Vec<FamilySession>,
    pub latest_quota: Option<FamilyLatestQuota>,
    pub timeline: Vec<SummaryTimelineBucket>,
    pub range_quota_delta: Option<Vec<RangeQuotaDeltaTier>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyReportResponse {
    pub ok: bool,
    pub accepted_slices: u32,
    pub accepted_hourly_buckets: u32,
    pub today_summary: FamilySummary,
    pub weekly_summary: FamilySummary,
    pub current_week_summary: Option<FamilySummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyFamilyAlert {
    pub key: String,
    pub kind: String,
    pub title: String,
    pub message: String,
    pub severity: String,
    pub current_value: f64,
    pub threshold: f64,
    pub account_key: String,
    pub tier_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyFamilyAlertEvent {
    pub account_key: String,
    pub member_name: String,
    pub triggered_at: i64,
    pub alerts: Vec<AgyFamilyAlert>,
}

pub(crate) fn take_pending_alerts() -> Vec<AgyFamilyAlertEvent> {
    PENDING_ALERTS
        .lock()
        .map(|mut pending| std::mem::take(&mut *pending))
        .unwrap_or_default()
}

pub(crate) fn deliver_alert_event(handle: &tauri::AppHandle, event: AgyFamilyAlertEvent) {
    if handle.get_webview_window("main").is_none() {
        if let Ok(mut pending) = PENDING_ALERTS.lock() {
            pending.push(event.clone());
            let overflow = pending.len().saturating_sub(10);
            if overflow > 0 {
                pending.drain(0..overflow);
            }
        }
    }

    #[cfg(not(test))]
    let title = format!(
        "Antigravity 家庭组提醒 · {}",
        event.member_name.chars().take(40).collect::<String>()
    );
    #[cfg(not(test))]
    let body = event
        .alerts
        .iter()
        .map(|alert| alert.message.as_str())
        .collect::<Vec<_>>()
        .join("\n")
        .chars()
        .take(500)
        .collect::<String>();

    #[cfg(all(not(test), target_os = "macos"))]
    {
        let title = title.clone();
        let body = body.clone();
        std::thread::spawn(move || {
            let _ = std::process::Command::new("/usr/bin/osascript")
                .args([
                    "-e",
                    "on run argv",
                    "-e",
                    "display notification (item 2 of argv) with title (item 1 of argv) sound name \"Glass\"",
                    "-e",
                    "end run",
                    "--",
                    &title,
                    &body,
                ])
                .output();
        });
    }
    #[cfg(all(not(test), target_os = "linux"))]
    {
        let title = title.clone();
        let body = body.clone();
        std::thread::spawn(move || {
            let _ = std::process::Command::new("notify-send")
                .args([&title, &body])
                .output();
        });
    }
    #[cfg(not(test))]
    let _ = (title.len(), body.len());

    #[cfg(all(not(test), target_os = "windows"))]
    if let Some(window) = handle.get_webview_window("main") {
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Critical));
    }

    crate::tray::show_main_window(handle);
    if let Err(error) = handle.emit(EVENT_AGY_FAMILY_ALERT, event) {
        log::warn!("failed to emit agy family alert: {error}");
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AgyFamilySyncReport {
    pub ok: bool,
    pub accounts_reported: u32,
    pub slices_reported: u32,
    pub quota_sampled: bool,
    pub alerts: Vec<AgyFamilyAlert>,
    pub summaries: Vec<FamilySummary>,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyFamilyStatus {
    pub config: AgyFamilyConfig,
    pub last_report_at: Option<i64>,
    pub last_report_error: Option<String>,
    pub last_quota_sample_at: Option<i64>,
    pub current_live_account: Option<String>,
    pub known_local_accounts: Vec<String>,
}

fn json_or_default<T>(raw: Option<String>) -> T
where
    T: DeserializeOwned + Default,
{
    raw.and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default()
}

pub(crate) fn load_config(db: &Database) -> Result<AgyFamilyConfig, AppError> {
    Ok(json_or_default::<AgyFamilyConfig>(db.get_setting(CONFIG_KEY)?).normalized())
}

pub(crate) fn save_config(
    db: &Database,
    config: &AgyFamilyConfig,
) -> Result<AgyFamilyConfig, AppError> {
    let mut normalized = config.clone().normalized();
    if normalized.member_id.is_empty() {
        let short: String = uuid::Uuid::new_v4()
            .simple()
            .to_string()
            .chars()
            .take(8)
            .collect();
        normalized.member_id = format!("member-{short}");
    }
    if normalized.member_name.is_empty() {
        normalized.member_name = normalized.member_id.clone();
    }
    let json =
        serde_json::to_string(&normalized).map_err(|source| AppError::JsonSerialize { source })?;
    db.set_setting(CONFIG_KEY, &json)?;
    Ok(normalized)
}

pub(crate) fn load_state(db: &Database) -> Result<AgyFamilyQuotaState, AppError> {
    Ok(json_or_default::<AgyFamilyQuotaState>(
        db.get_setting(STATE_KEY)?,
    ))
}

fn save_state(db: &Database, state: &AgyFamilyQuotaState) -> Result<(), AppError> {
    let json = serde_json::to_string(state).map_err(|source| AppError::JsonSerialize { source })?;
    db.set_setting(STATE_KEY, &json)
}

pub fn known_local_agy_accounts(db: &Database) -> Vec<String> {
    let mut accounts = HashSet::new();
    let providers = db
        .conn
        .lock()
        .ok()
        .and_then(|conn| {
            let mut stmt = conn
                .prepare(
                    "SELECT DISTINCT provider_id FROM proxy_request_logs
                     WHERE app_type = 'agy' AND provider_id LIKE '_agy_account:%'",
                )
                .ok()?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0)).ok()?;
            Some(rows.flatten().collect::<Vec<_>>())
        })
        .unwrap_or_default();
    for provider in providers {
        if let Some(key) =
            agy_account::parse_agy_account_provider_id(&provider).and_then(normalize_key)
        {
            accounts.insert(key);
        }
    }

    let store_path = crate::config::get_app_config_dir().join("agy_accounts.json");
    let store = std::fs::read(store_path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    if let Some(map) = store
        .as_ref()
        .and_then(|store| store.get("accounts"))
        .and_then(|value| value.as_object())
    {
        for (sub, value) in map {
            let key = value
                .get("email")
                .and_then(|value| value.as_str())
                .and_then(normalize_key)
                .or_else(|| normalize_key(sub));
            if let Some(key) = key {
                accounts.insert(key);
            }
        }
    }
    if let Some(status) = agy_account::last_known_status() {
        for account in status.accounts {
            let key = account
                .email
                .as_deref()
                .and_then(normalize_key)
                .or_else(|| normalize_key(&account.id));
            if let Some(key) = key {
                accounts.insert(key);
            }
        }
    }
    let mut result: Vec<String> = accounts.into_iter().collect();
    result.sort();
    result
}

fn session_seen_key(account_key: &str, session_id: &str) -> String {
    format!("{account_key}\u{1f}{session_id}")
}

fn session_delta_key(account_key: &str, date_utc: &str, session_id: &str) -> String {
    format!("{account_key}\u{1f}{date_utc}\u{1f}{session_id}")
}

fn slice_fingerprint(slice: &FamilyUsageSlice) -> String {
    format!(
        "{}|{}|{}|{}|{}|{:.6}|{:.2}|{:.2}|{}",
        slice.request_count,
        slice.input_tokens,
        slice.output_tokens,
        slice.cache_read_tokens,
        slice.cache_creation_tokens,
        slice.total_cost_usd,
        slice.quota_delta_5h_pct,
        slice.quota_delta_weekly_pct,
        slice.model,
    )
}

fn filter_changed_slices(
    account_key: &str,
    slices: Vec<FamilyUsageSlice>,
    last_reported: &HashMap<String, String>,
) -> Vec<FamilyUsageSlice> {
    slices
        .into_iter()
        .filter(|slice| {
            let key = session_delta_key(account_key, &slice.date_utc, &slice.session_id);
            last_reported
                .get(&key)
                .is_none_or(|previous| previous != &slice_fingerprint(slice))
        })
        .collect()
}

fn remember_reported_slices(
    state: &mut AgyFamilyQuotaState,
    account_key: &str,
    fingerprints: Vec<(String, String)>,
) {
    for (key, fingerprint) in fingerprints {
        state.last_reported_slices.insert(key, fingerprint);
    }
    let prefix = format!("{account_key}\u{1f}");
    let mut keys = state
        .last_reported_slices
        .keys()
        .filter(|key| key.starts_with(&prefix))
        .cloned()
        .collect::<Vec<_>>();
    if keys.len() <= MAX_REPORTED_SLICE_KEYS_PER_ACCOUNT {
        return;
    }
    keys.sort_unstable();
    let remove_count = keys.len() - MAX_REPORTED_SLICE_KEYS_PER_ACCOUNT;
    for key in keys.into_iter().take(remove_count) {
        state.last_reported_slices.remove(&key);
    }
}

fn hourly_key(account_key: &str, bucket_start: i64) -> String {
    format!("{account_key}\u{1f}{bucket_start}")
}

fn hourly_fingerprint(bucket: &FamilyHourlyBucket) -> String {
    format!(
        "{}|{}|{}|{}|{}|{:.6}|{}|{}",
        bucket.request_count,
        bucket.input_tokens,
        bucket.output_tokens,
        bucket.cache_read_tokens,
        bucket.cache_creation_tokens,
        bucket.total_cost_usd,
        bucket.session_count,
        bucket.models.join(","),
    )
}

fn filter_changed_hourly_buckets(
    account_key: &str,
    buckets: Vec<FamilyHourlyBucket>,
    last_reported: &HashMap<String, String>,
) -> Vec<FamilyHourlyBucket> {
    buckets
        .into_iter()
        .filter(|bucket| {
            let key = hourly_key(account_key, bucket.bucket_start);
            last_reported
                .get(&key)
                .is_none_or(|previous| previous != &hourly_fingerprint(bucket))
        })
        .collect()
}

fn remember_reported_hourly(
    state: &mut AgyFamilyQuotaState,
    account_key: &str,
    fingerprints: Vec<(String, String)>,
) {
    for (key, fingerprint) in fingerprints {
        state.last_reported_hourly.insert(key, fingerprint);
    }
    let prefix = format!("{account_key}\u{1f}");
    let mut keys = state
        .last_reported_hourly
        .keys()
        .filter(|key| key.starts_with(&prefix))
        .cloned()
        .collect::<Vec<_>>();
    if keys.len() <= MAX_REPORTED_HOURLY_KEYS_PER_ACCOUNT {
        return;
    }
    keys.sort_unstable();
    let remove_count = keys.len() - MAX_REPORTED_HOURLY_KEYS_PER_ACCOUNT;
    for key in keys.into_iter().take(remove_count) {
        state.last_reported_hourly.remove(&key);
    }
}

fn summarize_session_deltas(map: &HashMap<String, f64>) -> (f64, f64) {
    let sum_for = |suffix: &str| {
        map.iter()
            .filter(|(name, _)| name.ends_with(suffix))
            .map(|(_, value)| value)
            .sum::<f64>()
            .clamp(0.0, 100.0)
    };
    (sum_for("_five_hour"), sum_for("_weekly"))
}

pub fn attribute_quota_delta(
    state: &mut AgyFamilyQuotaState,
    account_key: &str,
    date_utc: &str,
    current_session_tokens: &HashMap<String, u64>,
    quota: &SubscriptionQuota,
    now_secs: i64,
) {
    let mut gains = HashMap::new();
    for (session_id, current) in current_session_tokens {
        let seen_key = session_seen_key(account_key, session_id);
        let previous = state
            .session_tokens_seen
            .get(&seen_key)
            .copied()
            .unwrap_or(0);
        let gain = current.saturating_sub(previous);
        state.session_tokens_seen.insert(seen_key, *current);
        if gain > 0 {
            gains.insert(session_id.clone(), gain);
        }
    }
    let total_gain = gains.values().sum::<u64>();
    let baselines = state.baselines.entry(account_key.to_string()).or_default();
    for tier in &quota.tiers {
        let previous = baselines.get(&tier.name);
        let delta = if let Some(previous) = previous {
            if previous.resets_at == tier.resets_at {
                (tier.utilization - previous.utilization).max(0.0)
            } else if total_gain > 0 {
                tier.utilization.max(0.0)
            } else {
                0.0
            }
        } else {
            0.0
        };
        if delta > 0.0 && total_gain > 0 {
            for (session_id, gain) in &gains {
                let share = delta * (*gain as f64 / total_gain as f64);
                if share <= 0.0 {
                    continue;
                }
                state
                    .session_quota_deltas
                    .entry(session_delta_key(account_key, date_utc, session_id))
                    .or_default()
                    .entry(tier.name.clone())
                    .and_modify(|value| *value += share)
                    .or_insert(share);
            }
        }
        baselines.insert(
            tier.name.clone(),
            TierBaseline {
                utilization: tier.utilization,
                resets_at: tier.resets_at.clone(),
                sampled_at: now_secs,
            },
        );
    }
}

fn total_tokens_sql() -> String {
    crate::services::sql_helpers::real_total_tokens_sql("l")
}

fn collect_current_session_tokens(
    db: &Database,
    account_key: &str,
    lookback_days: i64,
) -> Result<HashMap<String, u64>, AppError> {
    let provider_id = agy_account::agy_account_provider_id(account_key);
    let cutoff = now_secs() - lookback_days * 86400;
    let total = total_tokens_sql();
    let conn = lock_conn!(db.conn);
    let mut stmt = conn.prepare(&format!(
        "SELECT COALESCE(NULLIF(l.session_id, ''), l.request_id) AS session_id,
                COALESCE(SUM({total}), 0) AS total_tokens
         FROM proxy_request_logs l
         WHERE l.app_type = 'agy' AND l.provider_id = ?1 AND l.created_at >= ?2
         GROUP BY session_id"
    ))?;
    let rows = stmt.query_map(params![provider_id, cutoff], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, i64>(1)?.max(0) as u64,
        ))
    })?;
    let mut result = HashMap::new();
    for row in rows {
        let (session, tokens) = row?;
        result.insert(session, tokens);
    }
    Ok(result)
}

pub fn collect_account_slices(
    db: &Database,
    account_key: &str,
    state: &AgyFamilyQuotaState,
    lookback_days: i64,
) -> Result<Vec<FamilyUsageSlice>, AppError> {
    let provider_id = agy_account::agy_account_provider_id(account_key);
    let cutoff = now_secs() - lookback_days * 86400;
    let fresh = crate::services::sql_helpers::fresh_input_sql("l");
    let conn = lock_conn!(db.conn);
    let mut stmt = conn.prepare(&format!(
        "SELECT strftime('%Y-%m-%d', l.created_at, 'unixepoch') AS date_utc,
                COALESCE(NULLIF(l.session_id, ''), l.request_id) AS session_id,
                COALESCE(MAX(l.model), 'unknown') AS model,
                COUNT(*) AS request_count,
                COALESCE(SUM({fresh}), 0) AS input_tokens,
                COALESCE(SUM(l.output_tokens), 0) AS output_tokens,
                COALESCE(SUM(l.cache_read_tokens), 0) AS cache_read_tokens,
                COALESCE(SUM(l.cache_creation_tokens), 0) AS cache_creation_tokens,
                COALESCE(SUM(CAST(l.total_cost_usd AS REAL)), 0.0) AS total_cost_usd,
                MIN(l.created_at) AS first_seen_at,
                MAX(l.created_at) AS last_seen_at
         FROM proxy_request_logs l
         WHERE l.app_type = 'agy' AND l.provider_id = ?1 AND l.created_at >= ?2
         GROUP BY date_utc, session_id
         ORDER BY last_seen_at DESC
         LIMIT {MAX_SLICES_PER_ACCOUNT}"
    ))?;
    let rows = stmt.query_map(params![provider_id, cutoff], |row| {
        let date_utc: String = row.get(0)?;
        let session_id: String = row.get(1)?;
        let delta_key = session_delta_key(account_key, &date_utc, &session_id);
        let quota_deltas = state
            .session_quota_deltas
            .get(&delta_key)
            .cloned()
            .unwrap_or_default();
        let (quota_delta_5h_pct, quota_delta_weekly_pct) = summarize_session_deltas(&quota_deltas);
        Ok(FamilyUsageSlice {
            date_utc,
            session_id,
            model: row.get(2)?,
            request_count: row.get::<_, i64>(3)?.max(0) as u64,
            input_tokens: row.get::<_, i64>(4)?.max(0) as u64,
            output_tokens: row.get::<_, i64>(5)?.max(0) as u64,
            cache_read_tokens: row.get::<_, i64>(6)?.max(0) as u64,
            cache_creation_tokens: row.get::<_, i64>(7)?.max(0) as u64,
            total_cost_usd: row.get(8)?,
            quota_delta_5h_pct,
            quota_delta_weekly_pct,
            quota_deltas,
            first_seen_at: row.get(9)?,
            last_seen_at: row.get(10)?,
        })
    })?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }
    Ok(result)
}

pub fn collect_account_hourly_buckets(
    db: &Database,
    account_key: &str,
    lookback_days: i64,
) -> Result<Vec<FamilyHourlyBucket>, AppError> {
    let provider_id = agy_account::agy_account_provider_id(account_key);
    let cutoff = now_secs() - lookback_days * 86400;
    let fresh = crate::services::sql_helpers::fresh_input_sql("l");
    let conn = lock_conn!(db.conn);
    let mut stmt = conn.prepare(&format!(
        "SELECT (CAST(l.created_at AS INTEGER) / 3600) * 3600 AS bucket_start,
                COUNT(*) AS request_count,
                COALESCE(SUM({fresh}), 0) AS input_tokens,
                COALESCE(SUM(l.output_tokens), 0) AS output_tokens,
                COALESCE(SUM(l.cache_read_tokens), 0) AS cache_read_tokens,
                COALESCE(SUM(l.cache_creation_tokens), 0) AS cache_creation_tokens,
                COALESCE(SUM(CAST(l.total_cost_usd AS REAL)), 0.0) AS total_cost_usd,
                COUNT(DISTINCT COALESCE(NULLIF(l.session_id, ''), l.request_id)) AS session_count,
                GROUP_CONCAT(DISTINCT COALESCE(NULLIF(l.model, ''), 'unknown')) AS models
         FROM proxy_request_logs l
         WHERE l.app_type = 'agy' AND l.provider_id = ?1 AND l.created_at >= ?2
         GROUP BY bucket_start
         ORDER BY bucket_start DESC
         LIMIT {MAX_HOURLY_BUCKETS_PER_ACCOUNT}"
    ))?;
    let rows = stmt.query_map(params![provider_id, cutoff], |row| {
        let models_raw = row.get::<_, Option<String>>(8)?.unwrap_or_default();
        let mut models = models_raw
            .split(',')
            .map(str::trim)
            .filter(|model| !model.is_empty())
            .map(str::to_string)
            .collect::<Vec<_>>();
        models.sort();
        models.dedup();
        models.truncate(12);
        Ok(FamilyHourlyBucket {
            bucket_start: row.get(0)?,
            request_count: row.get::<_, i64>(1)?.max(0) as u64,
            input_tokens: row.get::<_, i64>(2)?.max(0) as u64,
            output_tokens: row.get::<_, i64>(3)?.max(0) as u64,
            cache_read_tokens: row.get::<_, i64>(4)?.max(0) as u64,
            cache_creation_tokens: row.get::<_, i64>(5)?.max(0) as u64,
            total_cost_usd: row.get(6)?,
            session_count: row.get::<_, i64>(7)?.max(0) as u64,
            models,
        })
    })?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }
    Ok(result)
}

#[allow(clippy::too_many_arguments)]
fn alert(
    key: String,
    kind: &str,
    title: &str,
    message: String,
    critical: bool,
    current_value: f64,
    threshold: f64,
    account_key: &str,
    tier_name: Option<String>,
) -> AgyFamilyAlert {
    AgyFamilyAlert {
        key,
        kind: kind.to_string(),
        title: title.to_string(),
        message,
        severity: if critical { "critical" } else { "warning" }.to_string(),
        current_value,
        threshold,
        account_key: account_key.to_string(),
        tier_name,
    }
}

#[allow(clippy::too_many_arguments)]
pub fn evaluate_alerts(
    config: &AgyFamilyConfig,
    account_key: &str,
    today: &FamilySummary,
    weekly: &FamilySummary,
    current_week: Option<&FamilySummary>,
    latest_quota: Option<&FamilyLatestQuota>,
    now_secs: i64,
    last_fired: &mut HashMap<String, i64>,
    bypass_cooldown: bool,
) -> Vec<AgyFamilyAlert> {
    if !config.alerts_enabled {
        return Vec::new();
    }
    let cooldown_secs = (config.alert_cooldown_mins.max(1) as i64) * 60;
    let mut alerts = Vec::new();
    let mut push_if_due = |next: AgyFamilyAlert| {
        let due = bypass_cooldown
            || last_fired
                .get(&next.key)
                .is_none_or(|fired| now_secs - fired >= cooldown_secs);
        if due {
            last_fired.insert(next.key.clone(), now_secs);
            alerts.push(next);
        }
    };
    let empty_member = FamilyMember::default();
    let my_today = today.my_usage.as_ref().unwrap_or(&empty_member);
    let my_weekly = weekly.my_usage.as_ref().unwrap_or(my_today);

    if let Some(limit) = config
        .daily_cost_limit_usd
        .filter(|limit| *limit > 0.0 && my_today.total_cost_usd >= *limit)
    {
        push_if_due(alert(
            format!("{account_key}:daily_cost"),
            "daily_cost",
            "每日费用达到上限",
            format!(
                "今日费用 ${:.4}，已达到上限 ${:.4}",
                my_today.total_cost_usd, limit
            ),
            my_today.total_cost_usd >= limit * 1.2,
            my_today.total_cost_usd,
            limit,
            account_key,
            None,
        ));
    }
    if let Some(limit) = config
        .weekly_cost_limit_usd
        .filter(|limit| *limit > 0.0 && my_weekly.total_cost_usd >= *limit)
    {
        push_if_due(alert(
            format!("{account_key}:weekly_cost"),
            "weekly_cost",
            "每周费用达到上限",
            format!(
                "近 7 天费用 ${:.4}，已达到上限 ${:.4}",
                my_weekly.total_cost_usd, limit
            ),
            my_weekly.total_cost_usd >= limit * 1.2,
            my_weekly.total_cost_usd,
            limit,
            account_key,
            None,
        ));
    }
    if let Some(limit) = config
        .daily_token_limit
        .filter(|limit| *limit > 0 && my_today.total_tokens >= *limit)
    {
        let current = my_today.total_tokens;
        push_if_due(alert(
            format!("{account_key}:daily_tokens"),
            "daily_tokens",
            "每日 Token 达到上限",
            format!("今日 Token {}，已达到上限 {}", current, limit),
            current >= limit.saturating_mul(6) / 5,
            current as f64,
            limit as f64,
            account_key,
            None,
        ));
    }
    if let Some(limit) = config.share_pct_limit.filter(|limit| {
        *limit > 0.0
            && weekly.family_total.total_cost_usd > 0.0
            && my_weekly.cost_share_pct >= *limit
    }) {
        push_if_due(alert(
            format!("{account_key}:share_pct"),
            "share_pct",
            "家庭组费用占比过高",
            format!(
                "你的费用占比 {:.1}%，已达到上限 {:.1}%",
                my_weekly.cost_share_pct, limit
            ),
            my_weekly.cost_share_pct >= limit * 1.2,
            my_weekly.cost_share_pct,
            limit,
            account_key,
            None,
        ));
    }
    let quota_week = current_week.unwrap_or(weekly);
    let my_quota_week = quota_week.my_usage.as_ref().unwrap_or(&empty_member);
    if let Some(limit) = config.weekly_quota_pct_limit.filter(|limit| *limit > 0.0) {
        if my_quota_week.weekly_quota_tiers.is_empty() {
            if my_quota_week.quota_delta_weekly_pct >= limit {
                push_if_due(alert(
                    format!("{account_key}:weekly_quota:total"),
                    "weekly_quota_pct",
                    "已达个人本周额度上限，请停止使用",
                    format!(
                        "本周个人额度消耗 {:.1}%，已达到上限 {:.1}%",
                        my_quota_week.quota_delta_weekly_pct, limit
                    ),
                    true,
                    my_quota_week.quota_delta_weekly_pct,
                    limit,
                    account_key,
                    None,
                ));
            }
        } else {
            for tier in &my_quota_week.weekly_quota_tiers {
                if tier.member_used_pct >= limit {
                    let reset_key = tier.resets_at.as_deref().unwrap_or("rolling");
                    let reset_text = tier
                        .resets_at
                        .as_deref()
                        .map(|value| format!("，重置时间 {value}"))
                        .unwrap_or_default();
                    push_if_due(alert(
                        format!("{account_key}:weekly_quota:{}:{reset_key}", tier.tier_name),
                        "weekly_quota_pct",
                        "已达个人本周额度上限，请停止使用",
                        format!(
                            "{} 本周个人额度已用 {:.1}%，达到上限 {:.1}%（家庭账号总用量 {:.1}%）{}",
                            tier.tier_name, tier.member_used_pct, limit, tier.account_used_pct, reset_text
                        ),
                        true,
                        tier.member_used_pct,
                        limit,
                        account_key,
                        Some(tier.tier_name.clone()),
                    ));
                }
            }
        }
    }
    let quota_with_limit = config.low_quota_remaining_pct.and_then(|limit| {
        latest_quota
            .or(weekly.latest_quota.as_ref())
            .or(today.latest_quota.as_ref())
            .map(|quota| (limit, quota))
    });
    if let Some((limit, quota)) = quota_with_limit {
        for tier in &quota.tiers {
            if tier.remaining_pct <= limit {
                push_if_due(alert(
                    format!("{account_key}:low_quota:{}", tier.name),
                    "low_quota",
                    "剩余额度偏低",
                    format!(
                        "{} 剩余 {:.1}%，低于阈值 {:.1}%",
                        tier.name, tier.remaining_pct, limit
                    ),
                    tier.remaining_pct <= 5.0,
                    tier.remaining_pct,
                    limit,
                    account_key,
                    Some(tier.name.clone()),
                ));
            }
        }
    }
    alerts
}

async fn read_json_response<T: DeserializeOwned>(
    response: reqwest::Response,
) -> Result<T, AppError> {
    let status = response.status();
    if !status.is_success() {
        let body = response.text().await.unwrap_or_default();
        return Err(AppError::HttpStatus {
            status: status.as_u16(),
            body: body.chars().take(500).collect(),
        });
    }
    response
        .json::<T>()
        .await
        .map_err(|error| AppError::Message(format!("family server returned invalid JSON: {error}")))
}

fn server_url(config: &AgyFamilyConfig, path: &str) -> String {
    format!("{}{}", config.server_url.trim_end_matches('/'), path)
}

async fn post_report(
    config: &AgyFamilyConfig,
    payload: &FamilyReportPayload,
) -> Result<FamilyReportResponse, AppError> {
    let url = server_url(config, "/api/report");
    let mut request = crate::proxy::http_client::get_for_url(&url)
        .post(&url)
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
        .json(payload);
    if !config.api_key.is_empty() {
        request = request.bearer_auth(&config.api_key);
    }
    let response = request
        .send()
        .await
        .map_err(|error| AppError::Message(format!("family report request failed: {error}")))?;
    read_json_response(response).await
}

pub async fn fetch_summary(
    db: &Database,
    account_key: Option<String>,
    range: &str,
    scope: Option<&str>,
    start_at: Option<i64>,
    end_at: Option<i64>,
) -> Result<FamilySummary, AppError> {
    let config = load_config(db)?;
    if config.server_url.is_empty() {
        return Err(AppError::Config("family server URL is empty".into()));
    }
    let account = account_key
        .filter(|value| !value.trim().is_empty())
        .or_else(|| config.tracked_accounts.first().cloned())
        .unwrap_or_else(|| "all".to_string());
    let range = if range.is_empty() {
        "current_week"
    } else {
        range
    };
    let url = server_url(&config, "/api/summary");
    let mut query = vec![
        ("accountKey", account),
        ("range", range.to_string()),
        ("memberId", config.member_id.clone()),
    ];
    if let Some(scope) = scope.filter(|scope| !scope.is_empty()) {
        query.push(("scope", scope.to_string()));
    }
    if let Some(start_at) = start_at {
        query.push(("startAt", start_at.to_string()));
    }
    if let Some(end_at) = end_at {
        query.push(("endAt", end_at.to_string()));
    }
    let mut request = crate::proxy::http_client::get_for_url(&url)
        .get(&url)
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
        .query(&query);
    if !config.api_key.is_empty() {
        request = request.bearer_auth(&config.api_key);
    }
    let response = request
        .send()
        .await
        .map_err(|error| AppError::Message(format!("family summary request failed: {error}")))?;
    read_json_response(response).await
}

fn empty_sync_report() -> AgyFamilySyncReport {
    AgyFamilySyncReport {
        ok: true,
        ..Default::default()
    }
}

fn quota_snapshot_from(quota: &SubscriptionQuota, captured_at: i64) -> FamilyQuotaSnapshot {
    FamilyQuotaSnapshot {
        captured_at,
        tiers: quota
            .tiers
            .iter()
            .map(|tier| FamilyQuotaTier {
                name: tier.name.clone(),
                utilization: tier.utilization.clamp(0.0, 100.0),
                remaining_pct: (100.0 - tier.utilization).clamp(0.0, 100.0),
                resets_at: tier.resets_at.clone(),
            })
            .collect(),
    }
}

fn has_new_tokens(
    state: &AgyFamilyQuotaState,
    account_key: &str,
    current: &HashMap<String, u64>,
) -> bool {
    current.iter().any(|(session, tokens)| {
        state
            .session_tokens_seen
            .get(&session_seen_key(account_key, session))
            .copied()
            .unwrap_or(0)
            < *tokens
    })
}

pub async fn report_and_check_alerts(
    db: Arc<Database>,
    app_handle: Option<tauri::AppHandle>,
    force_quota_sample: bool,
    bypass_cooldown: bool,
) -> Result<AgyFamilySyncReport, AppError> {
    let _report_guard = REPORT_MUTEX.lock().await;
    let (config, mut state) = {
        let db = db.clone();
        tauri::async_runtime::spawn_blocking(move || {
            Ok::<_, AppError>((load_config(&db)?, load_state(&db)?))
        })
        .await
        .map_err(|error| AppError::Message(format!("family config task failed: {error}")))??
    };
    if config.incomplete_reason().is_some() {
        return Ok(empty_sync_report());
    }

    let flush_db = db.clone();
    let guard = crate::services::session_usage::session_sync_mutex()
        .lock()
        .await;
    let _ = tauri::async_runtime::spawn_blocking(move || {
        if let Ok(cursors) = crate::services::session_usage::load_sync_cursors(&flush_db) {
            let _ = crate::services::session_usage_agy::sync_agy_usage_with_cursors(
                &flush_db, &cursors,
            );
        }
    })
    .await;
    drop(guard);

    let now = now_secs();
    let live_account =
        tauri::async_runtime::spawn_blocking(agy_account::current_live_account_key_blocking)
            .await
            .ok()
            .flatten();
    let live_tracked = live_account
        .as_ref()
        .filter(|account| config.tracked_accounts.contains(account))
        .cloned();

    let mut report = empty_sync_report();
    let mut quota_snapshot = None;
    if let Some(account) = live_tracked
        .as_ref()
        .filter(|_| config.sample_quota_on_sync || force_quota_sample)
        .cloned()
    {
        let token_db = db.clone();
        let token_account = account.clone();
        let current_tokens = tauri::async_runtime::spawn_blocking(move || {
            collect_current_session_tokens(&token_db, &token_account, LOOKBACK_DAYS)
        })
        .await
        .map_err(|error| AppError::Message(format!("family token query task failed: {error}")))?;
        let current_tokens = match current_tokens {
            Ok(tokens) => tokens,
            Err(error) => {
                report.errors.push(error.to_string());
                HashMap::new()
            }
        };
        let stale = state
            .last_quota_sample_at
            .is_none_or(|sampled| now - sampled > QUOTA_SAMPLE_STALE_SECS);
        let should_sample =
            force_quota_sample || has_new_tokens(&state, &account, &current_tokens) || stale;
        if should_sample {
            state.last_quota_sample_at = Some(now);
            match crate::services::subscription_agy::get_agy_subscription_quota().await {
                Ok(quota) if quota.success && !quota.tiers.is_empty() => {
                    let date_utc = utc_date_secs(now);
                    attribute_quota_delta(
                        &mut state,
                        &account,
                        &date_utc,
                        &current_tokens,
                        &quota,
                        now,
                    );
                    quota_snapshot = Some(quota_snapshot_from(&quota, now));
                    report.quota_sampled = true;
                }
                Ok(quota) => {
                    if let Some(error) = quota.error.or(quota.credential_message) {
                        report.errors.push(error);
                    }
                }
                Err(error) => report.errors.push(error),
            }
        }
    }

    let collect_db = db.clone();
    let collect_accounts = config.tracked_accounts.clone();
    let state_for_slices = state.clone();
    let collected = tauri::async_runtime::spawn_blocking(move || {
        let mut slices = Vec::new();
        let mut hourly = Vec::new();
        let mut errors = Vec::new();
        for account in collect_accounts {
            match collect_account_slices(&collect_db, &account, &state_for_slices, LOOKBACK_DAYS) {
                Ok(account_slices) => {
                    match collect_account_hourly_buckets(&collect_db, &account, LOOKBACK_DAYS) {
                        Ok(account_hourly) => hourly.push((account.clone(), account_hourly)),
                        Err(error) => errors.push(error.to_string()),
                    }
                    slices.push((account, account_slices));
                }
                Err(error) => errors.push(error.to_string()),
            }
        }
        (slices, hourly, errors)
    })
    .await
    .map_err(|error| AppError::Message(format!("family slice query task failed: {error}")))?;
    let (slices_by_account, hourly_by_account, collect_errors) = collected;
    report.errors.extend(collect_errors);

    for (account_key, slices) in slices_by_account {
        let hourly_buckets = hourly_by_account
            .iter()
            .find(|(account, _)| account == &account_key)
            .map(|(_, buckets)| buckets.clone())
            .unwrap_or_default();
        let hourly_buckets = if force_quota_sample {
            hourly_buckets
        } else {
            filter_changed_hourly_buckets(&account_key, hourly_buckets, &state.last_reported_hourly)
        };
        let sent_hourly_fingerprints = hourly_buckets
            .iter()
            .map(|bucket| {
                (
                    hourly_key(&account_key, bucket.bucket_start),
                    hourly_fingerprint(bucket),
                )
            })
            .collect::<Vec<_>>();
        let slices = if force_quota_sample {
            slices
        } else {
            filter_changed_slices(&account_key, slices, &state.last_reported_slices)
        };
        let sent_fingerprints = slices
            .iter()
            .map(|slice| {
                (
                    session_delta_key(&account_key, &slice.date_utc, &slice.session_id),
                    slice_fingerprint(slice),
                )
            })
            .collect::<Vec<_>>();
        let payload = FamilyReportPayload {
            member_id: config.member_id.clone(),
            member_name: config.member_name.clone(),
            account_key: account_key.clone(),
            slices,
            hourly_buckets,
            quota_snapshot: if Some(&account_key) == live_tracked.as_ref() {
                quota_snapshot.clone()
            } else {
                None
            },
        };
        match post_report(&config, &payload).await {
            Ok(response) => {
                remember_reported_slices(&mut state, &account_key, sent_fingerprints);
                remember_reported_hourly(&mut state, &account_key, sent_hourly_fingerprints);
                report.accounts_reported += 1;
                report.slices_reported += response.accepted_slices;
                let alerts = evaluate_alerts(
                    &config,
                    &account_key,
                    &response.today_summary,
                    &response.weekly_summary,
                    response.current_week_summary.as_ref(),
                    response.weekly_summary.latest_quota.as_ref(),
                    now,
                    &mut state.last_alert_fired_at,
                    bypass_cooldown,
                );
                if !alerts.is_empty() {
                    if let Some(handle) = &app_handle {
                        deliver_alert_event(
                            handle,
                            AgyFamilyAlertEvent {
                                account_key: account_key.clone(),
                                member_name: config.member_name.clone(),
                                triggered_at: now,
                                alerts: alerts.clone(),
                            },
                        );
                    }
                    report.alerts.extend(alerts);
                }
                report.summaries.push(
                    response
                        .current_week_summary
                        .unwrap_or(response.weekly_summary),
                );
            }
            Err(error) => report.errors.push(format!("{account_key}: {error}")),
        }
    }

    state.last_report_at = Some(now);
    state.last_report_error = if report.errors.is_empty() {
        None
    } else {
        Some(report.errors.join("; ").chars().take(1000).collect())
    };
    report.ok = report.errors.is_empty();
    {
        let save_db = db.clone();
        let save_state_value = state.clone();
        tauri::async_runtime::spawn_blocking(move || save_state(&save_db, &save_state_value))
            .await
            .map_err(|error| AppError::Message(format!("family state task failed: {error}")))??;
    }
    Ok(report)
}

pub(crate) async fn test_connection(server_url: &str, api_key: &str) -> Result<String, AppError> {
    let api_key = api_key.trim();
    let base = server_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err(AppError::Config("family server URL is empty".into()));
    }
    let health_url = format!("{base}/api/health");
    let health_response = crate::proxy::http_client::get_for_url(&health_url)
        .get(&health_url)
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS))
        .send()
        .await
        .map_err(|error| AppError::Message(format!("health request failed: {error}")))?;
    if !health_response.status().is_success() {
        return Err(AppError::HttpStatus {
            status: health_response.status().as_u16(),
            body: "health check failed".into(),
        });
    }
    let accounts_url = format!("{base}/api/accounts");
    let mut request = crate::proxy::http_client::get_for_url(&accounts_url)
        .get(&accounts_url)
        .timeout(Duration::from_secs(HTTP_TIMEOUT_SECS));
    if !api_key.is_empty() {
        request = request.bearer_auth(api_key);
    }
    let response = request
        .send()
        .await
        .map_err(|error| AppError::Message(format!("accounts request failed: {error}")))?;
    if !response.status().is_success() {
        return Err(AppError::HttpStatus {
            status: response.status().as_u16(),
            body: response.text().await.unwrap_or_default(),
        });
    }
    Ok("连接成功，服务器和共享密钥均可用".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::subscription::{CredentialStatus, QuotaTier};
    use serde_json::json;

    fn quota(tiers: Vec<(&str, f64, Option<&str>)>) -> SubscriptionQuota {
        SubscriptionQuota {
            tool: "agy".into(),
            credential_status: CredentialStatus::Valid,
            credential_message: None,
            success: true,
            tiers: tiers
                .into_iter()
                .map(|(name, utilization, resets_at)| QuotaTier {
                    name: name.into(),
                    utilization,
                    resets_at: resets_at.map(str::to_string),
                    used_value_usd: None,
                    max_value_usd: None,
                })
                .collect(),
            extra_usage: None,
            reset_credits: None,
            credits_balance: None,
            plan_name: None,
            error: None,
            queried_at: None,
        }
    }

    fn tokens(entries: &[(&str, u64)]) -> HashMap<String, u64> {
        entries
            .iter()
            .map(|(key, value)| (key.to_string(), *value))
            .collect()
    }

    #[test]
    fn quota_delta_first_sample_only_sets_baseline() {
        let mut state = AgyFamilyQuotaState::default();
        let current = tokens(&[("s1", 100)]);
        attribute_quota_delta(
            &mut state,
            "family",
            "2026-12-07",
            &current,
            &quota(vec![("agy_gemini_five_hour", 40.0, Some("r1"))]),
            100,
        );
        assert!(state.session_quota_deltas.is_empty());
        assert_eq!(
            state.baselines["family"]["agy_gemini_five_hour"].utilization,
            40.0
        );
    }

    #[test]
    fn quota_delta_attributes_full_delta_to_one_active_session() {
        let mut state = AgyFamilyQuotaState::default();
        let q0 = quota(vec![("agy_gemini_five_hour", 10.0, Some("r1"))]);
        attribute_quota_delta(
            &mut state,
            "family",
            "2026-12-07",
            &tokens(&[("s1", 100)]),
            &q0,
            100,
        );
        let q1 = quota(vec![("agy_gemini_five_hour", 18.0, Some("r1"))]);
        attribute_quota_delta(
            &mut state,
            "family",
            "2026-12-07",
            &tokens(&[("s1", 200)]),
            &q1,
            200,
        );
        let key = session_delta_key("family", "2026-12-07", "s1");
        assert!((state.session_quota_deltas[&key]["agy_gemini_five_hour"] - 8.0).abs() < 0.0001);
    }

    #[test]
    fn quota_delta_splits_proportionally_by_token_gain() {
        let mut state = AgyFamilyQuotaState::default();
        let q0 = quota(vec![("agy_gemini_weekly", 10.0, Some("w1"))]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &tokens(&[("a", 100), ("b", 100)]),
            &q0,
            100,
        );
        let q1 = quota(vec![("agy_gemini_weekly", 18.0, Some("w1"))]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &tokens(&[("a", 200), ("b", 400)]),
            &q1,
            200,
        );
        let a = session_delta_key("family", "d", "a");
        let b = session_delta_key("family", "d", "b");
        assert!((state.session_quota_deltas[&a]["agy_gemini_weekly"] - 2.0).abs() < 0.0001);
        assert!((state.session_quota_deltas[&b]["agy_gemini_weekly"] - 6.0).abs() < 0.0001);
    }

    #[test]
    fn quota_delta_window_reset_uses_new_window_utilization() {
        let mut state = AgyFamilyQuotaState::default();
        let q0 = quota(vec![("agy_gemini_weekly", 80.0, Some("w1"))]);
        attribute_quota_delta(&mut state, "family", "d", &tokens(&[("s", 100)]), &q0, 100);
        let q1 = quota(vec![("agy_gemini_weekly", 4.0, Some("w2"))]);
        attribute_quota_delta(&mut state, "family", "d", &tokens(&[("s", 200)]), &q1, 200);
        let key = session_delta_key("family", "d", "s");
        assert!((state.session_quota_deltas[&key]["agy_gemini_weekly"] - 4.0).abs() < 0.0001);
    }

    fn test_slice(session_id: &str) -> FamilyUsageSlice {
        FamilyUsageSlice {
            date_utc: "2026-12-07".into(),
            session_id: session_id.into(),
            model: "gemini".into(),
            request_count: 2,
            input_tokens: 100,
            output_tokens: 20,
            cache_read_tokens: 30,
            cache_creation_tokens: 10,
            total_cost_usd: 0.1234567,
            quota_delta_5h_pct: 1.234,
            quota_delta_weekly_pct: 2.345,
            ..Default::default()
        }
    }

    #[test]
    fn report_interval_clamps_between_60_and_86400() {
        for (input, expected) in [(10, 60), (1800, 1800), (999999, 86400)] {
            let config = AgyFamilyConfig {
                report_interval_secs: input,
                ..Default::default()
            }
            .normalized();
            assert_eq!(config.report_interval_secs, expected);
        }
    }

    #[test]
    fn filter_changed_slices_skips_unchanged_and_keeps_modified() {
        let account = "family@gmail.com";
        let unchanged = test_slice("unchanged");
        let token_original = test_slice("token");
        let cost_original = test_slice("cost");
        let quota_original = test_slice("quota");
        let baseline = [
            unchanged.clone(),
            token_original.clone(),
            cost_original.clone(),
            quota_original.clone(),
        ];
        let last_reported = baseline
            .iter()
            .map(|slice| {
                (
                    session_delta_key(account, &slice.date_utc, &slice.session_id),
                    slice_fingerprint(slice),
                )
            })
            .collect::<HashMap<_, _>>();

        let mut token_changed = token_original;
        token_changed.input_tokens += 1;
        let mut cost_changed = cost_original;
        cost_changed.total_cost_usd += 0.000001;
        let mut quota_changed = quota_original;
        quota_changed.quota_delta_weekly_pct += 0.1;

        let filtered = filter_changed_slices(
            account,
            vec![unchanged, token_changed, cost_changed, quota_changed],
            &last_reported,
        );
        let session_ids = filtered
            .iter()
            .map(|slice| slice.session_id.as_str())
            .collect::<Vec<_>>();
        assert_eq!(session_ids, vec!["token", "cost", "quota"]);
    }

    #[test]
    fn collect_slices_only_returns_requested_tracked_account() -> Result<(), AppError> {
        let db = Database::memory().unwrap();
        let now = now_secs();
        let date = utc_date_secs(now);
        {
            let conn = lock_conn!(db.conn);
            for (id, provider, session, tokens) in [
                ("r1", "_agy_account:family@gmail.com", "s-family", 100),
                ("r2", "_agy_account:personal@gmail.com", "s-personal", 200),
                ("r3", "_agy_session", "s-legacy", 300),
            ] {
                conn.execute(
                    "INSERT INTO proxy_request_logs (
                        request_id, provider_id, app_type, model, input_tokens, output_tokens,
                        cache_read_tokens, cache_creation_tokens, input_token_semantics,
                        total_cost_usd, latency_ms, status_code, session_id, created_at, data_source
                     ) VALUES (?1, ?2, 'agy', 'gemini', ?3, 10, 0, 0, 2, '0.01', 100, 200, ?4, ?5, 'agy_session')",
                    params![id, provider, tokens, session, now],
                )
                .unwrap();
            }
        }
        let mut state = AgyFamilyQuotaState::default();
        let delta_key = session_delta_key("family@gmail.com", &date, "s-family");
        state.session_quota_deltas.insert(
            delta_key,
            HashMap::from([
                ("agy_gemini_five_hour".to_string(), 1.5),
                ("agy_gemini_weekly".to_string(), 2.5),
            ]),
        );
        let slices = collect_account_slices(&db, "family@gmail.com", &state, 35).unwrap();
        assert_eq!(slices.len(), 1);
        assert_eq!(slices[0].session_id, "s-family");
        assert_eq!(slices[0].input_tokens, 100);
        assert!((slices[0].quota_delta_5h_pct - 1.5).abs() < 0.0001);
        assert!((slices[0].quota_delta_weekly_pct - 2.5).abs() < 0.0001);
        Ok(())
    }

    #[test]
    fn collect_hourly_buckets_splits_hours_and_excludes_other_accounts() -> Result<(), AppError> {
        let db = Database::memory().unwrap();
        let base = (now_secs() / 3600) * 3600;
        {
            let conn = lock_conn!(db.conn);
            for (id, provider, session, at) in [
                (
                    "h1",
                    "_agy_account:family@gmail.com",
                    "same-session",
                    base - 3600,
                ),
                ("h2", "_agy_account:family@gmail.com", "same-session", base),
                (
                    "h3",
                    "_agy_account:personal@gmail.com",
                    "same-session",
                    base,
                ),
            ] {
                conn.execute(
                    "INSERT INTO proxy_request_logs (
                        request_id, provider_id, app_type, model, input_tokens, output_tokens,
                        cache_read_tokens, cache_creation_tokens, input_token_semantics,
                        total_cost_usd, latency_ms, status_code, session_id, created_at, data_source
                     ) VALUES (?1, ?2, 'agy', 'gemini', 100, 10, 0, 0, 2, '0.01', 100, 200, ?3, ?4, 'agy_session')",
                    params![id, provider, session, at],
                )
                .unwrap();
            }
        }
        let buckets = collect_account_hourly_buckets(&db, "family@gmail.com", 35).unwrap();
        assert_eq!(buckets.len(), 2);
        assert!(buckets.iter().all(|bucket| bucket.session_count == 1));
        assert_eq!(
            buckets
                .iter()
                .map(|bucket| bucket.bucket_start)
                .collect::<HashSet<_>>()
                .len(),
            2
        );
        Ok(())
    }

    #[test]
    fn filter_changed_hourly_buckets_skips_unchanged() {
        let account = "family@gmail.com";
        let original = FamilyHourlyBucket {
            bucket_start: 3600,
            request_count: 2,
            input_tokens: 100,
            output_tokens: 20,
            total_cost_usd: 0.1,
            session_count: 1,
            models: vec!["gemini".into()],
            ..Default::default()
        };
        let mut changed = original.clone();
        changed.total_cost_usd += 0.1;
        let last = HashMap::from([(hourly_key(account, 3600), hourly_fingerprint(&original))]);
        let filtered = filter_changed_hourly_buckets(account, vec![original, changed], &last);
        assert_eq!(filtered.len(), 1);
        assert!((filtered[0].total_cost_usd - 0.2).abs() < 0.0001);
    }

    fn summary_with_mine(cost: f64, tokens: u64, share: f64, family_cost: f64) -> FamilySummary {
        let my_usage = FamilyMember {
            total_cost_usd: cost,
            total_tokens: tokens,
            cost_share_pct: share,
            ..Default::default()
        };
        FamilySummary {
            family_total: FamilyTotals {
                total_cost_usd: family_cost,
                ..Default::default()
            },
            my_usage: Some(my_usage),
            ..Default::default()
        }
    }

    #[test]
    fn evaluate_alerts_fire_and_respect_cooldown() {
        let config = AgyFamilyConfig {
            daily_cost_limit_usd: Some(1.0),
            weekly_cost_limit_usd: Some(5.0),
            daily_token_limit: Some(1000),
            share_pct_limit: Some(40.0),
            low_quota_remaining_pct: Some(20.0),
            ..Default::default()
        };
        let mut today = summary_with_mine(1.5, 1200, 0.0, 10.0);
        today.latest_quota = Some(FamilyLatestQuota {
            tiers: vec![FamilyQuotaTier {
                name: "agy_gemini_five_hour".into(),
                utilization: 85.0,
                remaining_pct: 15.0,
                resets_at: None,
            }],
            ..Default::default()
        });
        let weekly = summary_with_mine(6.0, 2000, 50.0, 10.0);
        let mut fired = HashMap::new();
        let alerts = evaluate_alerts(
            &config, "family", &today, &weekly, None, None, 1000, &mut fired, false,
        );
        let kinds: HashSet<_> = alerts.iter().map(|alert| alert.kind.as_str()).collect();
        assert_eq!(kinds.len(), 5);
        for kind in [
            "daily_cost",
            "weekly_cost",
            "daily_tokens",
            "share_pct",
            "low_quota",
        ] {
            assert!(kinds.contains(kind), "missing alert kind {kind}");
        }
        let duplicate = evaluate_alerts(
            &config, "family", &today, &weekly, None, None, 1001, &mut fired, false,
        );
        assert!(duplicate.is_empty());
        let bypass = evaluate_alerts(
            &config, "family", &today, &weekly, None, None, 1002, &mut fired, true,
        );
        assert_eq!(bypass.len(), alerts.len());
        let expired = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            None,
            None,
            1000 + 31 * 60,
            &mut fired,
            false,
        );
        assert_eq!(expired.len(), alerts.len());
    }

    #[test]
    fn weekly_quota_pct_alert_triggers_at_cap_and_ignores_day1_high_share() {
        let config = AgyFamilyConfig {
            daily_cost_limit_usd: None,
            weekly_cost_limit_usd: None,
            daily_token_limit: None,
            share_pct_limit: None,
            weekly_quota_pct_limit: Some(20.0),
            low_quota_remaining_pct: None,
            ..Default::default()
        };
        let today = FamilySummary::default();
        let mut current = FamilySummary {
            my_usage: Some(FamilyMember {
                weekly_quota_tiers: vec![MemberWeeklyQuotaTier {
                    tier_name: "agy_gemini_weekly".into(),
                    account_used_pct: 0.5,
                    baseline_used_pct: None,
                    tracked_used_pct: None,
                    member_used_pct: 0.5,
                    member_share_pct: 100.0,
                    resets_at: Some("2026-12-10T10:00:00Z".into()),
                    window_start: Some(1),
                }],
                max_weekly_quota_used_pct: 0.5,
                ..Default::default()
            }),
            ..Default::default()
        };
        let mut fired = HashMap::new();
        let day_one = evaluate_alerts(
            &config,
            "family",
            &today,
            &current,
            Some(&current),
            None,
            1000,
            &mut fired,
            false,
        );
        assert!(day_one.is_empty());

        if let Some(member) = current.my_usage.as_mut() {
            member.weekly_quota_tiers[0].member_used_pct = 20.1;
            member.max_weekly_quota_used_pct = 20.1;
        }
        let first = evaluate_alerts(
            &config,
            "family",
            &today,
            &current,
            Some(&current),
            None,
            1000,
            &mut fired,
            false,
        );
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].kind, "weekly_quota_pct");
        assert_eq!(first[0].severity, "critical");
        let duplicate = evaluate_alerts(
            &config,
            "family",
            &today,
            &current,
            Some(&current),
            None,
            1001,
            &mut fired,
            false,
        );
        assert!(duplicate.is_empty());
        if let Some(member) = current.my_usage.as_mut() {
            member.weekly_quota_tiers[0].resets_at = Some("2026-12-17T10:00:00Z".into());
        }
        let next_cycle = evaluate_alerts(
            &config,
            "family",
            &today,
            &current,
            Some(&current),
            None,
            1002,
            &mut fired,
            false,
        );
        assert_eq!(next_cycle.len(), 1);
    }

    #[test]
    fn config_json_uses_camel_case_contract() {
        let config = AgyFamilyConfig {
            server_url: "https://example.workers.dev".into(),
            ..Default::default()
        };
        let json = serde_json::to_value(config).unwrap();
        assert!(json.get("serverUrl").is_some());
        assert_eq!(json["lowQuotaRemainingPct"], json!(20.0));
    }
}
