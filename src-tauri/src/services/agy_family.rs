//! Google AI Ultra family-group usage reporting for Antigravity accounts.
//!
//! Only explicitly tracked `_agy_account:<key>` rows leave this device. Reports contain
//! aggregate per-session counters and quota percentages, never prompts or session content.

use crate::database::{lock_conn, Database};
use crate::error::AppError;
use crate::services::{agy_account, subscription::SubscriptionQuota};
use rusqlite::params;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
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
const ALERT_HISTORY_RETENTION_SECS: i64 = 8 * 24 * 60 * 60;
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

/// Antigravity bills Gemini models and Claude/GPT models against separate quota pools.
pub(crate) const BUCKET_GEMINI: &str = "gemini";
pub(crate) const BUCKET_THIRD_PARTY: &str = "third_party";
pub(crate) const BUCKET_UNKNOWN: &str = "unknown";
const PRE_CYCLE_SUFFIX: &str = ":pre";

/// Quota pool a model draws from. Names that identify neither pool stay `unknown` so they
/// are never silently charged to Gemini or Claude/GPT.
pub(crate) fn model_bucket(model: &str) -> &'static str {
    let model = model.trim().to_ascii_lowercase();
    if model.is_empty() || model == "unknown" {
        return BUCKET_UNKNOWN;
    }
    const THIRD_PARTY: [&str; 7] = [
        "claude",
        "gpt",
        "sonnet",
        "opus",
        "haiku",
        "anthropic",
        "openai",
    ];
    if THIRD_PARTY.iter().any(|keyword| model.contains(keyword)) {
        return BUCKET_THIRD_PARTY;
    }
    if model.contains("gemini") || model.contains("orchestrator") {
        return BUCKET_GEMINI;
    }
    BUCKET_UNKNOWN
}

/// Quota pool a subscription tier belongs to (`agy_third_party_*`, `agy_claude_gpt_*`, else Gemini).
pub(crate) fn tier_bucket(tier_name: &str) -> &'static str {
    let tier_name = tier_name.to_ascii_lowercase();
    if tier_name.contains("third_party")
        || tier_name.contains("claude")
        || tier_name.contains("gpt")
    {
        BUCKET_THIRD_PARTY
    } else {
        BUCKET_GEMINI
    }
}

fn parse_reset_secs(raw: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|value| value.timestamp())
}

/// Whether a tier sample still belongs to the quota window of the previous sample.
/// `None -> Some` is the first use of a fresh window, not a reset. `Some -> None` only counts as
/// a reset when the pool is back at ~0%; otherwise it is a transient missing reset time.
fn quota_window_changed(
    previous: &TierBaseline,
    resets_at: Option<&str>,
    utilization: f64,
) -> bool {
    match (previous.resets_at.as_deref(), resets_at) {
        (Some(old), Some(new)) => {
            if old == new {
                return false;
            }
            match (parse_reset_secs(old), parse_reset_secs(new)) {
                (Some(old), Some(new)) => (new - old).abs() >= 3600,
                _ => true,
            }
        }
        (Some(_), None) => utilization < 0.01,
        (None, _) => false,
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyUsageSlice {
    pub date_utc: String,
    pub session_id: String,
    /// `gemini` / `third_party` / `unknown`, with `:pre` for the part of a session that ran
    /// before the pool's latest weekly reset. Lets one session report separate rows per pool and cycle.
    pub slice_part: String,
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
    /// Per quota pool split of this hour (`gemini` / `third_party` / `unknown`).
    pub bucket_usage: BTreeMap<String, FamilyBucketUsage>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyBucketUsage {
    pub request_count: u64,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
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
    #[serde(default)]
    pub device_id: String,
    #[serde(default)]
    pub device_name: String,
    #[serde(default)]
    pub os: String,
    #[serde(default)]
    pub client_version: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyCall {
    pub id: String,
    pub ts: i64,
    pub account_key: Option<String>,
    pub session_id: String,
    pub model: String,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_creation_tokens: u64,
    pub total_cost_usd: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CallsUploadPayload {
    member_id: String,
    member_name: String,
    device_id: String,
    device_name: String,
    os: String,
    client_version: String,
    problem: Option<String>,
    sent_at: i64,
    calls: Vec<FamilyCall>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct CallsUploadResponse {
    ok: bool,
    #[allow(dead_code)]
    accepted_calls: u32,
    #[allow(dead_code)]
    rejected_calls: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyDeviceStatus {
    pub member_id: String,
    pub member_name: String,
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub client_version: String,
    pub problem: String,
    pub seen_at: i64,
    pub last_usage_at: Option<i64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyUnattributedUsage {
    pub member_id: String,
    pub member_name: String,
    pub request_count: u64,
    pub total_tokens: u64,
    pub total_cost_usd: f64,
    pub first_seen_at: i64,
    pub last_seen_at: i64,
    pub assigned_to: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyUntrackedPool {
    pub pool: String,
    pub tier_name: Option<String>,
    pub capacity_usd: Option<f64>,
    pub used_usd: Option<f64>,
    pub tracked_usd: f64,
    pub untracked_usd: Option<f64>,
    pub untracked_pct: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyQuotaProBase {
    pub gemini: Option<f64>,
    pub third_party: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyQuotaSettings {
    pub plan: String,
    pub pro_base_usd: FamilyQuotaProBase,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FamilyCapacityEstimate {
    pub gemini: Option<f64>,
    pub third_party: Option<f64>,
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
    pub devices: Vec<FamilyDeviceStatus>,
    pub unattributed: Vec<FamilyUnattributedUsage>,
    pub untracked: Vec<FamilyUntrackedPool>,
    pub quota_settings: FamilyQuotaSettings,
    pub capacity_estimate: FamilyCapacityEstimate,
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyFamilyQuotaResetReport {
    pub accounts_reset: Vec<String>,
    pub accounts_skipped: Vec<String>,
    pub removed_deltas: usize,
    pub sync: AgyFamilySyncReport,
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
    #[serde(default)]
    pub problem: Option<String>,
    #[serde(default)]
    pub unattributed_count: u64,
    #[serde(default)]
    pub unattributed_cost_usd: f64,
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

/// Gains are tracked per session and quota pool so a pool's quota delta only goes to sessions
/// that actually used models from that pool.
fn session_token_key(session_id: &str, bucket: &str) -> String {
    format!("{session_id}\u{1f}{bucket}")
}

fn split_session_token_key(key: &str) -> (&str, &str) {
    key.rsplit_once('\u{1f}').unwrap_or((key, BUCKET_UNKNOWN))
}

fn slice_report_key(account_key: &str, slice: &FamilyUsageSlice) -> String {
    if slice.slice_part.is_empty() {
        session_delta_key(account_key, &slice.date_utc, &slice.session_id)
    } else {
        session_delta_key(
            account_key,
            &slice.date_utc,
            &format!("{}\u{1f}{}", slice.session_id, slice.slice_part),
        )
    }
}

fn slice_fingerprint(slice: &FamilyUsageSlice) -> String {
    format!(
        "{}|{}|{}|{}|{}|{:.6}|{:.2}|{:.2}|{}|{}",
        slice.request_count,
        slice.input_tokens,
        slice.output_tokens,
        slice.cache_read_tokens,
        slice.cache_creation_tokens,
        slice.total_cost_usd,
        slice.quota_delta_5h_pct,
        slice.quota_delta_weekly_pct,
        slice.model,
        slice.slice_part,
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
            let key = slice_report_key(account_key, slice);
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
    let split = bucket
        .bucket_usage
        .iter()
        .map(|(name, usage)| {
            format!(
                "{name}:{}:{}:{:.6}",
                usage.request_count, usage.total_tokens, usage.total_cost_usd
            )
        })
        .collect::<Vec<_>>()
        .join(";");
    format!(
        "{}|{}|{}|{}|{}|{:.6}|{}|{}|{}",
        bucket.request_count,
        bucket.input_tokens,
        bucket.output_tokens,
        bucket.cache_read_tokens,
        bucket.cache_creation_tokens,
        bucket.total_cost_usd,
        bucket.session_count,
        bucket.models.join(","),
        split,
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

/// A pool reset makes every delta already attributed to that tier part of the previous cycle.
fn clear_tier_deltas(state: &mut AgyFamilyQuotaState, account_key: &str, tier_name: &str) {
    let prefix = format!("{account_key}\u{1f}");
    state.session_quota_deltas.retain(|key, deltas| {
        if key.starts_with(&prefix) {
            deltas.remove(tier_name);
        }
        !deltas.is_empty()
    });
}

/// Drops per-session quota deltas older than the reporting lookback so local state stays bounded.
fn prune_session_quota_deltas(state: &mut AgyFamilyQuotaState, now_secs: i64) {
    let oldest_date = utc_date_secs(now_secs - LOOKBACK_DAYS * 86400);
    state.session_quota_deltas.retain(|key, _| {
        key.split('\u{1f}')
            .nth(1)
            .is_none_or(|date| date >= oldest_date.as_str())
    });
}

/// `current_session_tokens` is keyed by [`session_token_key`] (session + quota pool).
pub fn attribute_quota_delta(
    state: &mut AgyFamilyQuotaState,
    account_key: &str,
    date_utc: &str,
    current_session_tokens: &HashMap<String, u64>,
    quota: &SubscriptionQuota,
    now_secs: i64,
) {
    let mut gains: HashMap<String, u64> = HashMap::new();
    for (token_key, current) in current_session_tokens {
        let seen_key = session_seen_key(account_key, token_key);
        let previous = state
            .session_tokens_seen
            .get(&seen_key)
            .copied()
            .unwrap_or(0);
        let gain = current.saturating_sub(previous);
        state.session_tokens_seen.insert(seen_key, *current);
        if gain > 0 {
            gains.insert(token_key.clone(), gain);
        }
    }
    for tier in &quota.tiers {
        let previous = state
            .baselines
            .get(account_key)
            .and_then(|baselines| baselines.get(&tier.name))
            .cloned();
        let window_changed = previous.as_ref().is_some_and(|previous| {
            quota_window_changed(previous, tier.resets_at.as_deref(), tier.utilization)
        });
        if window_changed {
            clear_tier_deltas(state, account_key, &tier.name);
        }
        let delta = match &previous {
            Some(previous) if !window_changed => (tier.utilization - previous.utilization).max(0.0),
            Some(_) => tier.utilization.max(0.0),
            None => 0.0,
        };
        if delta > 0.0 {
            let bucket = tier_bucket(&tier.name);
            let pick = |wanted: &str| {
                gains
                    .iter()
                    .filter(|(key, _)| split_session_token_key(key).1 == wanted)
                    .map(|(key, gain)| (split_session_token_key(key).0.to_string(), *gain))
                    .collect::<Vec<_>>()
            };
            // Only sessions on the same pool consume it; unclassified models are the fallback.
            // Gains on the other pool never absorb this delta.
            let mut targets = pick(bucket);
            if targets.is_empty() {
                targets = pick(BUCKET_UNKNOWN);
            }
            let total_gain = targets.iter().map(|(_, gain)| gain).sum::<u64>();
            if total_gain > 0 {
                for (session_id, gain) in targets {
                    let share = delta * (gain as f64 / total_gain as f64);
                    if share <= 0.0 {
                        continue;
                    }
                    state
                        .session_quota_deltas
                        .entry(session_delta_key(account_key, date_utc, &session_id))
                        .or_default()
                        .entry(tier.name.clone())
                        .and_modify(|value| *value += share)
                        .or_insert(share);
                }
            }
        }
        // A transient missing reset time must not erase the known window.
        let resets_at = if window_changed {
            tier.resets_at.clone()
        } else {
            tier.resets_at.clone().or_else(|| {
                previous
                    .as_ref()
                    .and_then(|previous| previous.resets_at.clone())
            })
        };
        state
            .baselines
            .entry(account_key.to_string())
            .or_default()
            .insert(
                tier.name.clone(),
                TierBaseline {
                    utilization: tier.utilization,
                    resets_at,
                    sampled_at: now_secs,
                },
            );
    }
    prune_session_quota_deltas(state, now_secs);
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
                COALESCE(NULLIF(l.model, ''), 'unknown') AS model,
                COALESCE(SUM({total}), 0) AS total_tokens
         FROM proxy_request_logs l
         WHERE l.app_type = 'agy' AND l.provider_id = ?1 AND l.created_at >= ?2
         GROUP BY session_id, model"
    ))?;
    let rows = stmt.query_map(params![provider_id, cutoff], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?.max(0) as u64,
        ))
    })?;
    let mut result = HashMap::new();
    for row in rows {
        let (session, model, tokens) = row?;
        *result
            .entry(session_token_key(&session, model_bucket(&model)))
            .or_insert(0) += tokens;
    }
    Ok(result)
}

/// Start of the current weekly cycle of a pool, from the latest quota sample: the window opens
/// seven days before its reset; once the reset time has passed, the new cycle starts at it.
fn pool_cycle_start(
    state: &AgyFamilyQuotaState,
    account_key: &str,
    bucket: &str,
    now: i64,
) -> Option<i64> {
    let baselines = state.baselines.get(account_key)?;
    let starts = baselines
        .iter()
        .filter(|(name, _)| name.ends_with("_weekly") && tier_bucket(name) == bucket)
        .filter_map(|(name, baseline)| {
            let reset = parse_reset_secs(baseline.resets_at.as_deref()?)?;
            let start = if reset > now {
                reset - 7 * 86400
            } else {
                reset
            };
            Some((name.as_str(), start))
        })
        .collect::<Vec<_>>();
    starts
        .iter()
        .find(|(name, _)| *name == "agy_gemini_weekly")
        .or_else(|| starts.iter().max_by_key(|(_, start)| *start))
        .map(|(_, start)| *start)
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct QuotaResetOutcome {
    pub accounts_reset: Vec<String>,
    pub accounts_skipped: Vec<String>,
    pub removed_deltas: usize,
}

pub(crate) fn reset_quota_deltas_to_current_cycle(
    state: &mut AgyFamilyQuotaState,
    accounts: &[String],
    now: i64,
) -> QuotaResetOutcome {
    let mut outcome = QuotaResetOutcome::default();
    for account in accounts {
        let Some(gemini_start) = pool_cycle_start(state, account, BUCKET_GEMINI, now) else {
            outcome.accounts_skipped.push(account.clone());
            continue;
        };
        let third_start =
            pool_cycle_start(state, account, BUCKET_THIRD_PARTY, now).unwrap_or(gemini_start);
        let gemini_cutoff = utc_date_secs(gemini_start);
        let third_cutoff = utc_date_secs(third_start);
        let prefix = format!("{account}\u{1f}");
        let mut empty_keys = Vec::new();
        for (key, tiers) in state.session_quota_deltas.iter_mut() {
            if !key.starts_with(&prefix) {
                continue;
            }
            let date = key.split('\u{1f}').nth(1).unwrap_or("");
            let before = tiers.len();
            tiers.retain(|tier, _| {
                let cutoff = if tier_bucket(tier) == BUCKET_THIRD_PARTY {
                    &third_cutoff
                } else {
                    &gemini_cutoff
                };
                date >= cutoff.as_str()
            });
            outcome.removed_deltas += before - tiers.len();
            if tiers.is_empty() {
                empty_keys.push(key.clone());
            }
        }
        for key in empty_keys {
            state.session_quota_deltas.remove(&key);
        }
        outcome.accounts_reset.push(account.clone());
    }
    outcome
}

#[derive(Default)]
struct SlicePartAccumulator {
    request_count: u64,
    input_tokens: u64,
    output_tokens: u64,
    cache_read_tokens: u64,
    cache_creation_tokens: u64,
    total_cost_usd: f64,
    first_seen_at: i64,
    last_seen_at: i64,
    model_requests: BTreeMap<String, u64>,
}

pub fn collect_account_slices(
    db: &Database,
    account_key: &str,
    state: &AgyFamilyQuotaState,
    lookback_days: i64,
) -> Result<Vec<FamilyUsageSlice>, AppError> {
    let provider_id = agy_account::agy_account_provider_id(account_key);
    let now = now_secs();
    let cutoff = now - lookback_days * 86400;
    let gemini_start = pool_cycle_start(state, account_key, BUCKET_GEMINI, now).unwrap_or(i64::MIN);
    let third_party_start =
        pool_cycle_start(state, account_key, BUCKET_THIRD_PARTY, now).unwrap_or(i64::MIN);
    let fresh = crate::services::sql_helpers::fresh_input_sql("l");
    let mut parts: BTreeMap<(String, String, String), SlicePartAccumulator> = BTreeMap::new();
    {
        let conn = lock_conn!(db.conn);
        let mut stmt = conn.prepare(&format!(
            "SELECT strftime('%Y-%m-%d', l.created_at, 'unixepoch') AS date_utc,
                    COALESCE(NULLIF(l.session_id, ''), l.request_id) AS session_id,
                    COALESCE(NULLIF(l.model, ''), 'unknown') AS model,
                    CASE WHEN l.created_at >= ?3 THEN 1 ELSE 0 END AS after_gemini_reset,
                    CASE WHEN l.created_at >= ?4 THEN 1 ELSE 0 END AS after_third_party_reset,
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
             GROUP BY date_utc, session_id, model, after_gemini_reset, after_third_party_reset"
        ))?;
        let mut rows = stmt.query(params![
            provider_id,
            cutoff,
            gemini_start,
            third_party_start
        ])?;
        while let Some(row) = rows.next()? {
            let date_utc: String = row.get(0)?;
            let session_id: String = row.get(1)?;
            let model: String = row.get(2)?;
            let bucket = model_bucket(&model);
            let after_reset: i64 = if bucket == BUCKET_THIRD_PARTY {
                row.get(4)?
            } else {
                row.get(3)?
            };
            let part = if after_reset == 1 {
                bucket.to_string()
            } else {
                format!("{bucket}{PRE_CYCLE_SUFFIX}")
            };
            let requests = row.get::<_, i64>(5)?.max(0) as u64;
            let first_seen_at: i64 = row.get(11)?;
            let last_seen_at: i64 = row.get(12)?;
            let entry = parts.entry((date_utc, session_id, part)).or_default();
            if entry.request_count == 0 {
                entry.first_seen_at = first_seen_at;
            }
            entry.request_count += requests;
            entry.input_tokens += row.get::<_, i64>(6)?.max(0) as u64;
            entry.output_tokens += row.get::<_, i64>(7)?.max(0) as u64;
            entry.cache_read_tokens += row.get::<_, i64>(8)?.max(0) as u64;
            entry.cache_creation_tokens += row.get::<_, i64>(9)?.max(0) as u64;
            entry.total_cost_usd += row.get::<_, f64>(10)?;
            entry.first_seen_at = entry.first_seen_at.min(first_seen_at);
            entry.last_seen_at = entry.last_seen_at.max(last_seen_at);
            *entry.model_requests.entry(model).or_insert(0) += requests;
        }
    }

    // A part whose whole day sits on one side of the reset keeps the plain pool name, so a row
    // only gets the `:pre` suffix on the day the reset actually split it.
    let mut split_keys = HashSet::new();
    // Pools that have a current-cycle part for a (date, session).
    let mut current_pools = HashSet::new();
    for (date, session, part) in parts.keys() {
        if let Some(bucket) = part.strip_suffix(PRE_CYCLE_SUFFIX) {
            if parts.contains_key(&(date.clone(), session.clone(), bucket.to_string())) {
                split_keys.insert((date.clone(), session.clone(), bucket.to_string()));
            }
        } else {
            current_pools.insert((date.clone(), session.clone(), part.clone()));
        }
    }
    let mut result = Vec::new();
    for ((date_utc, session_id, part), acc) in parts {
        let base_bucket = part
            .strip_suffix(PRE_CYCLE_SUFFIX)
            .unwrap_or(&part)
            .to_string();
        let is_pre = part.ends_with(PRE_CYCLE_SUFFIX);
        let slice_part = if is_pre
            && !split_keys.contains(&(date_utc.clone(), session_id.clone(), base_bucket.clone()))
        {
            base_bucket.clone()
        } else {
            part.clone()
        };
        let session_deltas =
            state
                .session_quota_deltas
                .get(&session_delta_key(account_key, &date_utc, &session_id));
        // Deltas belong to the current cycle (a reset clears them), so a `:pre` part gets none.
        let quota_deltas = if slice_part.ends_with(PRE_CYCLE_SUFFIX) {
            HashMap::new()
        } else {
            session_deltas
                .map(|deltas| {
                    deltas
                        .iter()
                        .filter(|(tier, _)| {
                            let pool = tier_bucket(tier);
                            if base_bucket == BUCKET_UNKNOWN {
                                // Unclassified parts only keep deltas no classified part claims.
                                !current_pools.contains(&(
                                    date_utc.clone(),
                                    session_id.clone(),
                                    pool.to_string(),
                                ))
                            } else {
                                pool == base_bucket
                            }
                        })
                        .map(|(tier, value)| (tier.clone(), *value))
                        .collect::<HashMap<_, _>>()
                })
                .unwrap_or_default()
        };
        let (quota_delta_5h_pct, quota_delta_weekly_pct) = summarize_session_deltas(&quota_deltas);
        let model = acc
            .model_requests
            .iter()
            .max_by_key(|(_, requests)| **requests)
            .map(|(model, _)| model.clone())
            .unwrap_or_else(|| "unknown".to_string());
        result.push(FamilyUsageSlice {
            date_utc,
            session_id,
            slice_part,
            model,
            request_count: acc.request_count,
            input_tokens: acc.input_tokens,
            output_tokens: acc.output_tokens,
            cache_read_tokens: acc.cache_read_tokens,
            cache_creation_tokens: acc.cache_creation_tokens,
            total_cost_usd: acc.total_cost_usd,
            quota_delta_5h_pct,
            quota_delta_weekly_pct,
            quota_deltas,
            first_seen_at: acc.first_seen_at,
            last_seen_at: acc.last_seen_at,
        });
    }
    result.sort_by_key(|slice| std::cmp::Reverse(slice.last_seen_at));
    result.truncate(MAX_SLICES_PER_ACCOUNT as usize);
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
            bucket_usage: BTreeMap::new(),
        })
    })?;
    let mut result = Vec::new();
    for row in rows {
        result.push(row?);
    }

    let total = total_tokens_sql();
    let mut split_stmt = conn.prepare(&format!(
        "SELECT (CAST(l.created_at AS INTEGER) / 3600) * 3600 AS bucket_start,
                COALESCE(NULLIF(l.model, ''), 'unknown') AS model,
                COUNT(*) AS request_count,
                COALESCE(SUM({total}), 0) AS total_tokens,
                COALESCE(SUM(CAST(l.total_cost_usd AS REAL)), 0.0) AS total_cost_usd
         FROM proxy_request_logs l
         WHERE l.app_type = 'agy' AND l.provider_id = ?1 AND l.created_at >= ?2
         GROUP BY bucket_start, model"
    ))?;
    let split_rows = split_stmt.query_map(params![provider_id, cutoff], |row| {
        Ok((
            row.get::<_, i64>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?.max(0) as u64,
            row.get::<_, i64>(3)?.max(0) as u64,
            row.get::<_, f64>(4)?,
        ))
    })?;
    let mut splits: HashMap<i64, BTreeMap<String, FamilyBucketUsage>> = HashMap::new();
    for row in split_rows {
        let (bucket_start, model, requests, tokens, cost) = row?;
        let usage = splits
            .entry(bucket_start)
            .or_default()
            .entry(model_bucket(&model).to_string())
            .or_default();
        usage.request_count += requests;
        usage.total_tokens += tokens;
        usage.total_cost_usd += cost;
    }
    for bucket in &mut result {
        if let Some(split) = splits.remove(&bucket.bucket_start) {
            bucket.bucket_usage = split;
        }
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
    last_fired.retain(|_, fired| now_secs.saturating_sub(*fired) <= ALERT_HISTORY_RETENTION_SECS);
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
    let cycle = current_week.unwrap_or(weekly);
    let my_cycle = cycle.my_usage.as_ref().unwrap_or(&empty_member);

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
        .filter(|limit| *limit > 0.0 && my_cycle.total_cost_usd >= *limit)
    {
        push_if_due(alert(
            format!("{account_key}:weekly_cost"),
            "weekly_cost",
            "每周费用达到上限",
            format!(
                "本重置周期费用 ${:.4}，已达到上限 ${:.4}",
                my_cycle.total_cost_usd, limit
            ),
            my_cycle.total_cost_usd >= limit * 1.2,
            my_cycle.total_cost_usd,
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
        *limit > 0.0 && cycle.family_total.total_cost_usd > 0.0 && my_cycle.cost_share_pct >= *limit
    }) {
        push_if_due(alert(
            format!("{account_key}:share_pct"),
            "share_pct",
            "家庭组费用占比过高",
            format!(
                "本重置周期你的费用占比 {:.1}%，已达到上限 {:.1}%",
                my_cycle.cost_share_pct, limit
            ),
            my_cycle.cost_share_pct >= limit * 1.2,
            my_cycle.cost_share_pct,
            limit,
            account_key,
            None,
        ));
    }
    if let Some(limit) = config.weekly_quota_pct_limit.filter(|limit| *limit > 0.0) {
        if my_cycle.weekly_quota_tiers.is_empty() {
            if my_cycle.quota_delta_weekly_pct >= limit {
                push_if_due(alert(
                    format!("{account_key}:weekly_quota:total"),
                    "weekly_quota_pct",
                    "已达个人本周额度上限，请停止使用",
                    format!(
                        "本周个人额度消耗 {:.1}%，已达到上限 {:.1}%",
                        my_cycle.quota_delta_weekly_pct, limit
                    ),
                    true,
                    my_cycle.quota_delta_weekly_pct,
                    limit,
                    account_key,
                    None,
                ));
            }
        } else {
            for tier in &my_cycle.weekly_quota_tiers {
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
                let critical = tier.remaining_pct <= 5.0;
                let level = if critical { "critical" } else { "low" };
                let cycle = tier
                    .resets_at
                    .as_deref()
                    .filter(|value| !value.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| utc_date_secs(now_secs));
                let key = format!("{account_key}:low_quota:{}:{cycle}:{level}", tier.name);
                if last_fired.contains_key(&key) {
                    continue;
                }
                last_fired.insert(key.clone(), now_secs);
                alerts.push(alert(
                    key,
                    "low_quota",
                    "剩余额度偏低",
                    format!(
                        "{} 剩余 {:.1}%，低于阈值 {:.1}%",
                        tier.name, tier.remaining_pct, limit
                    ),
                    critical,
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

// ─── Per-call upload ─────────────────────────────────────────

const CALLS_BATCH_SIZE: usize = 500;
const UNATTRIBUTED_PROBLEM_DAYS: i64 = 7;

#[derive(Debug, Clone, Default)]
pub(crate) struct DeviceMetadata {
    pub device_id: String,
    pub device_name: String,
    pub os: String,
    pub client_version: String,
}

pub(crate) fn device_metadata() -> Result<DeviceMetadata, AppError> {
    Ok(DeviceMetadata {
        device_id: family_device_id()?,
        device_name: crate::services::sync_protocol::detect_system_device_name()
            .unwrap_or_else(|| "Unknown Device".to_string()),
        os: std::env::consts::OS.to_string(),
        client_version: env!("CARGO_PKG_VERSION").to_string(),
    })
}

/// Random per-device id persisted in the device-local store, never in the exportable settings.
/// A failing read or write is an error: silently regenerating would spawn a new device on the
/// dashboard every run.
fn family_device_id() -> Result<String, AppError> {
    let path = crate::live::engine::DeviceStore::for_device().file("agy-family-device-id");
    match std::fs::read_to_string(&path) {
        Ok(existing) => {
            let trimmed = existing.trim();
            if !trimmed.is_empty() {
                return Ok(trimmed.chars().take(80).collect());
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(source) => {
            return Err(AppError::Io {
                path: path.to_string_lossy().into_owned(),
                source,
            })
        }
    }
    let id = uuid::Uuid::new_v4().to_string();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|source| AppError::Io {
            path: parent.to_string_lossy().into_owned(),
            source,
        })?;
    }
    crate::config::atomic_write_private(&path, id.as_bytes())?;
    Ok(id)
}

fn calls_target(config: &AgyFamilyConfig) -> String {
    format!("{}\u{1f}{}", config.server_url, config.member_id)
}

/// Session ids whose transcript/database lives under an API-key profile root: those rows are
/// attributed to the key profile's own provider and never join family reporting.
pub(crate) fn key_profile_session_ids_in(root: &std::path::Path) -> HashSet<String> {
    let mut ids = HashSet::new();
    let Ok(entries) = std::fs::read_dir(root) else {
        return ids;
    };
    for entry in entries.flatten() {
        let base = entry.path().join("antigravity-cli");
        if let Ok(brain) = std::fs::read_dir(base.join("brain")) {
            for child in brain.flatten() {
                if child.file_type().is_ok_and(|kind| kind.is_dir()) {
                    if let Ok(name) = child.file_name().into_string() {
                        ids.insert(name);
                    }
                }
            }
        }
        if let Ok(conversations) = std::fs::read_dir(base.join("conversations")) {
            for child in conversations.flatten() {
                let path = child.path();
                if path.extension().is_some_and(|ext| ext == "db") {
                    if let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) {
                        ids.insert(stem.to_string());
                    }
                }
            }
        }
    }
    ids
}

fn key_profile_session_ids() -> HashSet<String> {
    key_profile_session_ids_in(&crate::agy_config::key_profiles_root())
}

fn call_fingerprint(call: &FamilyCall) -> String {
    format!(
        "{}:{}:{}:{}:{:.6}:{}:{}",
        call.input_tokens,
        call.output_tokens,
        call.cache_read_tokens,
        call.cache_creation_tokens,
        call.total_cost_usd,
        call.model,
        call.account_key.as_deref().unwrap_or("")
    )
}

/// One row of proxy_request_logs as a family call, with fresh-input token semantics.
fn collect_family_calls(
    db: &Database,
    tracked_accounts: &[String],
    lookback_days: i64,
    key_profile_sessions: &HashSet<String>,
) -> Result<Vec<(String, FamilyCall)>, AppError> {
    let cutoff = now_secs() - lookback_days * 86400;
    let fresh = crate::services::sql_helpers::fresh_input_sql("l");
    let conn = lock_conn!(db.conn);
    let mut stmt = conn.prepare(&format!(
        "SELECT l.request_id, l.created_at,
                COALESCE(NULLIF(l.session_id, ''), l.request_id) AS session_id,
                COALESCE(NULLIF(l.model, ''), 'unknown') AS model,
                COALESCE({fresh}, 0) AS input_tokens,
                COALESCE(l.output_tokens, 0) AS output_tokens,
                COALESCE(l.cache_read_tokens, 0) AS cache_read_tokens,
                COALESCE(l.cache_creation_tokens, 0) AS cache_creation_tokens,
                COALESCE(CAST(l.total_cost_usd AS REAL), 0.0) AS total_cost_usd,
                l.provider_id
         FROM proxy_request_logs l
         WHERE l.app_type = 'agy' AND l.data_source = 'agy_session' AND l.created_at >= ?1
           AND (l.request_model IS NULL OR l.request_model NOT LIKE 'ccs-%')"
    ))?;
    let rows = stmt.query_map(params![cutoff], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, i64>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, i64>(4)?.max(0) as u64,
            row.get::<_, i64>(5)?.max(0) as u64,
            row.get::<_, i64>(6)?.max(0) as u64,
            row.get::<_, i64>(7)?.max(0) as u64,
            row.get::<_, f64>(8)?,
            row.get::<_, String>(9)?,
        ))
    })?;
    let mut calls = Vec::new();
    for row in rows {
        let (
            request_id,
            ts,
            session_id,
            model,
            input_tokens,
            output_tokens,
            cache_read_tokens,
            cache_creation_tokens,
            total_cost_usd,
            provider_id,
        ) = row?;
        if key_profile_sessions.contains(&session_id) {
            continue;
        }
        let account_key = if provider_id == "_agy_session" {
            None
        } else {
            let Some(key) = agy_account::parse_agy_account_provider_id(&provider_id) else {
                continue;
            };
            let key = key.to_string();
            if !tracked_accounts.contains(&key) {
                continue;
            }
            Some(key)
        };
        let call = FamilyCall {
            id: crate::services::sync_protocol::sha256_hex(request_id.as_bytes()),
            ts,
            account_key,
            session_id,
            model,
            input_tokens,
            output_tokens,
            cache_read_tokens,
            cache_creation_tokens,
            total_cost_usd,
        };
        calls.push((request_id, call));
    }
    Ok(calls)
}

/// Collect the request_id + call pairs whose fingerprint changed since the last successful
/// upload, pruning ledger rows whose request no longer exists locally.
fn collect_pending_calls(
    db: &Database,
    config: &AgyFamilyConfig,
    force: bool,
) -> Result<Vec<(String, FamilyCall)>, AppError> {
    let target = calls_target(config);
    let key_profile_sessions = key_profile_session_ids();
    let all = collect_family_calls(
        db,
        &config.tracked_accounts,
        LOOKBACK_DAYS,
        &key_profile_sessions,
    )?;
    let conn = lock_conn!(db.conn);
    let mut ledger: HashMap<String, String> = HashMap::new();
    {
        let mut stmt = conn.prepare(
            "SELECT request_id, fingerprint FROM agy_family_sent_calls WHERE target = ?1",
        )?;
        let rows = stmt.query_map(params![target], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (request_id, fingerprint) = row?;
            ledger.insert(request_id, fingerprint);
        }
    }
    let mut all_fingerprints = HashMap::new();
    let mut pending = Vec::new();
    for (request_id, call) in &all {
        let fingerprint = call_fingerprint(call);
        all_fingerprints.insert(request_id.clone(), fingerprint.clone());
        if force || ledger.get(request_id) != Some(&fingerprint) {
            pending.push((request_id.clone(), call.clone()));
        }
    }
    // Drop ledger rows whose request no longer exists locally, in one transaction: a batch
    // of per-row autocommits would pay one fsync per row.
    let mut stale = Vec::new();
    for request_id in ledger.keys() {
        if !all_fingerprints.contains_key(request_id) {
            stale.push(request_id.clone());
        }
    }
    if !stale.is_empty() {
        let tx = conn
            .unchecked_transaction()
            .map_err(|e| AppError::Database(e.to_string()))?;
        for request_id in stale {
            tx.execute(
                "DELETE FROM agy_family_sent_calls WHERE target = ?1 AND request_id = ?2",
                params![target, request_id],
            )
            .map_err(|e| AppError::Database(e.to_string()))?;
        }
        tx.commit().map_err(|e| AppError::Database(e.to_string()))?;
    }
    Ok(pending)
}

fn mark_calls_sent(
    db: &Database,
    config: &AgyFamilyConfig,
    sent: &[(String, FamilyCall)],
) -> Result<(), AppError> {
    let target = calls_target(config);
    let conn = lock_conn!(db.conn);
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| AppError::Database(e.to_string()))?;
    for (request_id, call) in sent {
        tx.execute(
            "INSERT INTO agy_family_sent_calls (target, request_id, fingerprint)
             VALUES (?1, ?2, ?3)
             ON CONFLICT (target, request_id) DO UPDATE SET fingerprint = excluded.fingerprint",
            params![target, request_id, call_fingerprint(call)],
        )
        .map_err(|e| AppError::Database(e.to_string()))?;
    }
    tx.commit().map_err(|e| AppError::Database(e.to_string()))?;
    Ok(())
}

async fn post_calls(
    config: &AgyFamilyConfig,
    payload: &CallsUploadPayload,
) -> Result<CallsUploadResponse, AppError> {
    let url = server_url(config, "/api/calls");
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
        .map_err(|error| AppError::Message(format!("family calls request failed: {error}")))?;
    read_json_response(response).await
}

/// Upload pending per-call rows in batches of 500, marking the local ledger only after a
/// successful batch. Always posts at least once so the server sees a device heartbeat.
async fn upload_family_calls(
    db: &Arc<Database>,
    config: &AgyFamilyConfig,
    device: &DeviceMetadata,
    problem: Option<&str>,
    force: bool,
) -> Result<u32, AppError> {
    let collect_db = db.clone();
    let collect_config = config.clone();
    let pending = tauri::async_runtime::spawn_blocking(move || {
        collect_pending_calls(&collect_db, &collect_config, force)
    })
    .await
    .map_err(|error| AppError::Message(format!("family calls query task failed: {error}")))??;
    let mut uploaded = 0u32;
    let build_payload = |calls: Vec<FamilyCall>| CallsUploadPayload {
        member_id: config.member_id.clone(),
        member_name: config.member_name.clone(),
        device_id: device.device_id.clone(),
        device_name: device.device_name.clone(),
        os: device.os.clone(),
        client_version: device.client_version.clone(),
        problem: problem.map(str::to_string),
        sent_at: now_secs(),
        calls,
    };
    if pending.is_empty() {
        post_calls(config, &build_payload(Vec::new())).await?;
        return Ok(0);
    }
    for chunk in pending.chunks(CALLS_BATCH_SIZE) {
        let calls = chunk
            .iter()
            .map(|(_, call)| call.clone())
            .collect::<Vec<_>>();
        let response = post_calls(config, &build_payload(calls)).await?;
        if !response.ok {
            return Err(AppError::Message(
                "family server rejected the calls batch".into(),
            ));
        }
        let mark_db = db.clone();
        let mark_config = config.clone();
        let sent = chunk.to_vec();
        tauri::async_runtime::spawn_blocking(move || {
            mark_calls_sent(&mark_db, &mark_config, &sent)
        })
        .await
        .map_err(|error| {
            AppError::Message(format!("family calls ledger task failed: {error}"))
        })??;
        uploaded += chunk.len() as u32;
    }
    Ok(uploaded)
}

/// Count and cost of rows still stored under `_agy_session` in the last `days` days.
fn count_unattributed_calls(
    db: &Database,
    days: i64,
    key_profile_sessions: &HashSet<String>,
) -> Result<(u64, f64), AppError> {
    let cutoff = now_secs() - days * 86400;
    let conn = lock_conn!(db.conn);
    let mut stmt = conn.prepare(
        "SELECT COALESCE(NULLIF(l.session_id, ''), l.request_id) AS session_id,
                COALESCE(CAST(l.total_cost_usd AS REAL), 0.0) AS total_cost_usd
         FROM proxy_request_logs l
         WHERE l.app_type = 'agy' AND l.data_source = 'agy_session'
           AND l.provider_id = '_agy_session' AND l.created_at >= ?1
           AND (l.request_model IS NULL OR l.request_model NOT LIKE 'ccs-%')",
    )?;
    let rows = stmt.query_map(params![cutoff], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, f64>(1)?))
    })?;
    let mut count = 0u64;
    let mut cost = 0.0;
    for row in rows {
        let (session_id, row_cost) = row?;
        if key_profile_sessions.contains(&session_id) {
            continue;
        }
        count += 1;
        cost += row_cost;
    }
    Ok((count, cost))
}

/// Problem string for the family config: unresolved live login, untracked live account or
/// unattributed calls in the last week. Also returns the raw unattributed count and cost.
pub(crate) fn family_problem_state(
    db: &Database,
    config: &AgyFamilyConfig,
    live_account: Option<&str>,
) -> Result<(Option<String>, u64, f64), AppError> {
    if !config.enabled || config.incomplete_reason().is_some() {
        return Ok((None, 0, 0.0));
    }
    let key_profile_sessions = key_profile_session_ids();
    let (count, cost) =
        count_unattributed_calls(db, UNATTRIBUTED_PROBLEM_DAYS, &key_profile_sessions)?;
    let mut problems = Vec::new();
    match live_account {
        None => problems.push("无法识别当前登录的 Google 账号".to_string()),
        // Uploaded to the shared dashboard, so the untracked account itself stays private.
        Some(account)
            if !config
                .tracked_accounts
                .iter()
                .any(|tracked| tracked == account) =>
        {
            problems.push("当前登录的 Google 账号未纳入家庭组统计".to_string());
        }
        _ => {}
    }
    if count > 0 {
        problems.push(format!(
            "近 7 天有 {count} 次调用未能识别账号（约 ${cost:.2}）"
        ));
    }
    let problem = if problems.is_empty() {
        None
    } else {
        Some(problems.join("；"))
    };
    Ok((problem, count, cost))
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

    // Without a durable device id the per-call upload would register a new device every run,
    // so it is skipped entirely; the legacy report falls back to the pre-device-id shape.
    let (device, device_id_ok) = match device_metadata() {
        Ok(device) => (device, true),
        Err(error) => {
            report.errors.push(error.to_string());
            (
                DeviceMetadata {
                    device_id: "default".to_string(),
                    device_name: crate::services::sync_protocol::detect_system_device_name()
                        .unwrap_or_else(|| "Unknown Device".to_string()),
                    os: std::env::consts::OS.to_string(),
                    client_version: env!("CARGO_PKG_VERSION").to_string(),
                },
                false,
            )
        }
    };
    let problem_db = db.clone();
    let problem_config = config.clone();
    let problem_live = live_account.clone();
    let problem_state = tauri::async_runtime::spawn_blocking(move || {
        family_problem_state(&problem_db, &problem_config, problem_live.as_deref())
    })
    .await
    .map_err(|error| AppError::Message(format!("family problem task failed: {error}")));
    let problem = match problem_state {
        Ok(Ok((problem, _, _))) => problem,
        Ok(Err(error)) => {
            report.errors.push(error.to_string());
            None
        }
        Err(error) => {
            report.errors.push(error.to_string());
            None
        }
    };

    // Per-call rows go up before the aggregate report so the server-side summaries
    // already include them. Old servers without /api/calls still get the legacy report.
    if device_id_ok {
        match upload_family_calls(
            &db,
            &config,
            &device,
            problem.as_deref(),
            force_quota_sample,
        )
        .await
        {
            Ok(_) => {}
            Err(AppError::HttpStatus { status: 404, .. }) => {
                report
                    .errors
                    .push("家庭组服务端版本过旧，请先更新服务端".to_string());
            }
            Err(error) => report.errors.push(error.to_string()),
        }
    }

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
                    slice_report_key(&account_key, slice),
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
            device_id: device.device_id.clone(),
            device_name: device.device_name.clone(),
            os: device.os.clone(),
            client_version: device.client_version.clone(),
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

pub async fn reset_quota_to_current_cycle(
    db: Arc<Database>,
    app_handle: Option<tauri::AppHandle>,
) -> Result<AgyFamilyQuotaResetReport, AppError> {
    let report_guard = REPORT_MUTEX.lock().await;
    let outcome = {
        let db = db.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let config = load_config(&db)?;
            if let Some(reason) = config.incomplete_reason() {
                return Err(AppError::Message(format!(
                    "family reporting is not configured: {reason}"
                )));
            }
            let mut state = load_state(&db)?;
            let outcome = reset_quota_deltas_to_current_cycle(
                &mut state,
                &config.tracked_accounts,
                now_secs(),
            );
            save_state(&db, &state)?;
            Ok::<_, AppError>(outcome)
        })
        .await
        .map_err(|error| AppError::Message(format!("family quota reset task failed: {error}")))??
    };
    drop(report_guard);
    let sync = report_and_check_alerts(db, app_handle, true, true).await?;
    Ok(AgyFamilyQuotaResetReport {
        accounts_reset: outcome.accounts_reset,
        accounts_skipped: outcome.accounts_skipped,
        removed_deltas: outcome.removed_deltas,
        sync,
    })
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
                    pace_window: Default::default(),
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
    fn reset_keeps_only_current_cycle_quota_deltas() {
        let now = chrono::DateTime::parse_from_rfc3339("2026-12-16T12:00:00Z")
            .unwrap()
            .timestamp();
        let mut state = AgyFamilyQuotaState::default();
        state.baselines.insert(
            "a@x.com".into(),
            HashMap::from([
                (
                    "agy_gemini_weekly".to_string(),
                    TierBaseline {
                        utilization: 0.0,
                        resets_at: Some("2026-12-20T03:24:19Z".into()),
                        sampled_at: now,
                    },
                ),
                (
                    "agy_third_party_weekly".to_string(),
                    TierBaseline {
                        utilization: 0.0,
                        resets_at: Some("2026-12-23T08:37:20Z".into()),
                        sampled_at: now,
                    },
                ),
            ]),
        );
        for (account, date, session, tiers) in [
            (
                "a@x.com",
                "2026-12-11",
                "s1",
                vec![("agy_gemini_weekly", 1.4)],
            ),
            (
                "a@x.com",
                "2026-12-13",
                "s2",
                vec![("agy_gemini_weekly", 0.5)],
            ),
            (
                "a@x.com",
                "2026-12-14",
                "s3",
                vec![("agy_gemini_weekly", 6.0), ("agy_third_party_weekly", 2.0)],
            ),
            (
                "a@x.com",
                "2026-12-16",
                "s4",
                vec![
                    ("agy_third_party_weekly", 17.5),
                    ("agy_third_party_five_hour", 35.0),
                ],
            ),
            (
                "b@x.com",
                "2026-12-01",
                "s1",
                vec![("agy_gemini_weekly", 3.0)],
            ),
            (
                "c@x.com",
                "2026-12-01",
                "s1",
                vec![("agy_gemini_weekly", 1.0)],
            ),
        ] {
            state.session_quota_deltas.insert(
                session_delta_key(account, date, session),
                tiers
                    .into_iter()
                    .map(|(tier, delta)| (tier.to_string(), delta))
                    .collect(),
            );
        }

        let outcome = reset_quota_deltas_to_current_cycle(
            &mut state,
            &["a@x.com".to_string(), "c@x.com".to_string()],
            now,
        );

        assert_eq!(
            outcome,
            QuotaResetOutcome {
                accounts_reset: vec!["a@x.com".to_string()],
                accounts_skipped: vec!["c@x.com".to_string()],
                removed_deltas: 2,
            }
        );
        assert_eq!(
            state.session_quota_deltas,
            HashMap::from([
                (
                    session_delta_key("a@x.com", "2026-12-13", "s2"),
                    HashMap::from([("agy_gemini_weekly".to_string(), 0.5)]),
                ),
                (
                    session_delta_key("a@x.com", "2026-12-14", "s3"),
                    HashMap::from([("agy_gemini_weekly".to_string(), 6.0)]),
                ),
                (
                    session_delta_key("a@x.com", "2026-12-16", "s4"),
                    HashMap::from([
                        ("agy_third_party_weekly".to_string(), 17.5),
                        ("agy_third_party_five_hour".to_string(), 35.0),
                    ]),
                ),
                (
                    session_delta_key("b@x.com", "2026-12-01", "s1"),
                    HashMap::from([("agy_gemini_weekly".to_string(), 3.0)]),
                ),
                (
                    session_delta_key("c@x.com", "2026-12-01", "s1"),
                    HashMap::from([("agy_gemini_weekly".to_string(), 1.0)]),
                ),
            ])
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

    #[test]
    fn model_and_tier_buckets_separate_gemini_from_claude_gpt() {
        assert_eq!(model_bucket("Gemini 3.8 Flash (High)"), BUCKET_GEMINI);
        assert_eq!(model_bucket("gemini-pro-orchestrator"), BUCKET_GEMINI);
        assert_eq!(
            model_bucket("Claude Opus 4.6 (Thinking)"),
            BUCKET_THIRD_PARTY
        );
        assert_eq!(model_bucket("claude-sonnet-4@20250514"), BUCKET_THIRD_PARTY);
        assert_eq!(model_bucket("gpt-oss-120b"), BUCKET_THIRD_PARTY);
        assert_eq!(model_bucket("MODEL_PLACEHOLDER_M12"), BUCKET_UNKNOWN);
        assert_eq!(model_bucket(""), BUCKET_UNKNOWN);
        assert_eq!(tier_bucket("agy_gemini_weekly"), BUCKET_GEMINI);
        assert_eq!(tier_bucket("agy_third_party_weekly"), BUCKET_THIRD_PARTY);
        assert_eq!(tier_bucket("agy_claude_gpt_five_hour"), BUCKET_THIRD_PARTY);
    }

    #[test]
    fn quota_delta_only_goes_to_sessions_on_the_same_pool() {
        let mut state = AgyFamilyQuotaState::default();
        let gemini = session_token_key("g", BUCKET_GEMINI);
        let claude = session_token_key("c", BUCKET_THIRD_PARTY);
        let q0 = quota(vec![
            ("agy_gemini_weekly", 10.0, Some("w1")),
            ("agy_third_party_weekly", 20.0, Some("t1")),
        ]);
        let start = HashMap::from([(gemini.clone(), 100), (claude.clone(), 100)]);
        attribute_quota_delta(&mut state, "family", "d", &start, &q0, 100);
        let q1 = quota(vec![
            ("agy_gemini_weekly", 18.0, Some("w1")),
            ("agy_third_party_weekly", 24.0, Some("t1")),
        ]);
        let next = HashMap::from([(gemini, 200), (claude, 900)]);
        attribute_quota_delta(&mut state, "family", "d", &next, &q1, 200);
        let g = &state.session_quota_deltas[&session_delta_key("family", "d", "g")];
        let c = &state.session_quota_deltas[&session_delta_key("family", "d", "c")];
        assert!((g["agy_gemini_weekly"] - 8.0).abs() < 0.0001);
        assert!(!g.contains_key("agy_third_party_weekly"));
        assert!((c["agy_third_party_weekly"] - 4.0).abs() < 0.0001);
        assert!(!c.contains_key("agy_gemini_weekly"));
    }

    #[test]
    fn quota_delta_from_other_pool_is_not_charged_to_unrelated_sessions() {
        let mut state = AgyFamilyQuotaState::default();
        let claude = session_token_key("c", BUCKET_THIRD_PARTY);
        let q0 = quota(vec![("agy_gemini_weekly", 10.0, Some("w1"))]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &HashMap::from([(claude.clone(), 1)]),
            &q0,
            1,
        );
        // Gemini grew while this device only ran Claude: another member used Gemini.
        let q1 = quota(vec![("agy_gemini_weekly", 30.0, Some("w1"))]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &HashMap::from([(claude, 500)]),
            &q1,
            2,
        );
        assert!(state.session_quota_deltas.is_empty());
    }

    #[test]
    fn weekly_reset_clears_previous_cycle_deltas_for_that_tier_only() {
        let mut state = AgyFamilyQuotaState::default();
        let s = session_token_key("s", BUCKET_GEMINI);
        let c = session_token_key("c", BUCKET_THIRD_PARTY);
        let q0 = quota(vec![
            ("agy_gemini_weekly", 10.0, Some("2026-12-13T03:00:00Z")),
            ("agy_third_party_weekly", 10.0, Some("2026-12-14T03:00:00Z")),
        ]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &HashMap::from([(s.clone(), 1), (c.clone(), 1)]),
            &q0,
            1,
        );
        let q1 = quota(vec![
            ("agy_gemini_weekly", 18.0, Some("2026-12-13T03:00:00Z")),
            ("agy_third_party_weekly", 15.0, Some("2026-12-14T03:00:00Z")),
        ]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &HashMap::from([(s.clone(), 2), (c.clone(), 2)]),
            &q1,
            2,
        );
        // Gemini resets (new window a week later); Claude/GPT keeps its window.
        let q2 = quota(vec![
            ("agy_gemini_weekly", 3.0, Some("2026-12-20T05:00:00Z")),
            ("agy_third_party_weekly", 15.0, Some("2026-12-14T03:00:20Z")),
        ]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &HashMap::from([(s, 3), (c, 2)]),
            &q2,
            3,
        );
        let s_deltas = &state.session_quota_deltas[&session_delta_key("family", "d", "s")];
        let c_deltas = &state.session_quota_deltas[&session_delta_key("family", "d", "c")];
        assert!((s_deltas["agy_gemini_weekly"] - 3.0).abs() < 0.0001);
        assert!((c_deltas["agy_third_party_weekly"] - 5.0).abs() < 0.0001);
    }

    #[test]
    fn missing_reset_time_with_usage_is_not_treated_as_reset() {
        let mut state = AgyFamilyQuotaState::default();
        let s = session_token_key("s", BUCKET_GEMINI);
        let q0 = quota(vec![(
            "agy_gemini_weekly",
            10.0,
            Some("2026-12-13T03:00:00Z"),
        )]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &HashMap::from([(s.clone(), 1)]),
            &q0,
            1,
        );
        let q1 = quota(vec![("agy_gemini_weekly", 14.0, None)]);
        attribute_quota_delta(
            &mut state,
            "family",
            "d",
            &HashMap::from([(s.clone(), 2)]),
            &q1,
            2,
        );
        let q2 = quota(vec![(
            "agy_gemini_weekly",
            16.0,
            Some("2026-12-13T03:00:00Z"),
        )]);
        attribute_quota_delta(&mut state, "family", "d", &HashMap::from([(s, 3)]), &q2, 3);
        let deltas = &state.session_quota_deltas[&session_delta_key("family", "d", "s")];
        assert!((deltas["agy_gemini_weekly"] - 6.0).abs() < 0.0001);
        assert_eq!(
            state.baselines["family"]["agy_gemini_weekly"]
                .resets_at
                .as_deref(),
            Some("2026-12-13T03:00:00Z")
        );
    }

    #[test]
    fn collect_slices_split_mixed_session_by_pool_and_reset() -> Result<(), AppError> {
        let db = Database::memory().unwrap();
        let day_start = (now_secs() / 86400 - 1) * 86400;
        let date = utc_date_secs(day_start);
        {
            let conn = lock_conn!(db.conn);
            for (id, model, at, cost) in [
                ("m1", "Gemini 3.8 Flash", day_start + 3600, "0.10"),
                ("m2", "Claude Opus 4.6 (Thinking)", day_start + 7200, "0.40"),
                ("m3", "Gemini 3.8 Flash", day_start + 10800, "0.20"),
            ] {
                conn.execute(
                    "INSERT INTO proxy_request_logs (
                        request_id, provider_id, app_type, model, input_tokens, output_tokens,
                        cache_read_tokens, cache_creation_tokens, input_token_semantics,
                        total_cost_usd, latency_ms, status_code, session_id, created_at, data_source
                     ) VALUES (?1, '_agy_account:family@gmail.com', 'agy', ?2, 100, 10, 0, 0, 2, ?3, 100, 200, 'mix', ?4, 'agy_session')",
                    params![id, model, cost, at],
                )
                .unwrap();
            }
        }
        let gemini_reset = day_start + 5400 + 7 * 86400;
        let mut state = AgyFamilyQuotaState::default();
        state.baselines.insert(
            "family@gmail.com".into(),
            HashMap::from([(
                "agy_gemini_weekly".to_string(),
                TierBaseline {
                    utilization: 3.0,
                    resets_at: chrono::DateTime::from_timestamp(gemini_reset, 0)
                        .map(|value| value.to_rfc3339()),
                    sampled_at: 0,
                },
            )]),
        );
        state.session_quota_deltas.insert(
            session_delta_key("family@gmail.com", &date, "mix"),
            HashMap::from([
                ("agy_gemini_weekly".to_string(), 2.0),
                ("agy_third_party_weekly".to_string(), 1.0),
            ]),
        );
        let slices = collect_account_slices(&db, "family@gmail.com", &state, 35).unwrap();
        let by_part = slices
            .iter()
            .map(|slice| (slice.slice_part.as_str(), slice))
            .collect::<HashMap<_, _>>();
        assert_eq!(by_part.len(), 3, "{slices:?}");
        let gemini = by_part["gemini"];
        let gemini_pre = by_part["gemini:pre"];
        let claude = by_part["third_party"];
        assert!((gemini.total_cost_usd - 0.20).abs() < 0.0001);
        assert!((gemini_pre.total_cost_usd - 0.10).abs() < 0.0001);
        assert!((claude.total_cost_usd - 0.40).abs() < 0.0001);
        assert_eq!(claude.model, "Claude Opus 4.6 (Thinking)");
        assert!((gemini.quota_delta_weekly_pct - 2.0).abs() < 0.0001);
        assert!((claude.quota_delta_weekly_pct - 1.0).abs() < 0.0001);
        assert!(gemini_pre.quota_deltas.is_empty());
        assert!(slices.iter().all(|slice| slice.session_id == "mix"));
        Ok(())
    }

    #[test]
    fn hourly_buckets_report_cost_per_pool() -> Result<(), AppError> {
        let db = Database::memory().unwrap();
        let hour = (now_secs() / 3600 - 1) * 3600;
        {
            let conn = lock_conn!(db.conn);
            for (id, model, cost) in [
                ("h1", "gemini-3.8-flash", "0.10"),
                ("h2", "claude-opus-4.6", "0.30"),
            ] {
                conn.execute(
                    "INSERT INTO proxy_request_logs (
                        request_id, provider_id, app_type, model, input_tokens, output_tokens,
                        cache_read_tokens, cache_creation_tokens, input_token_semantics,
                        total_cost_usd, latency_ms, status_code, session_id, created_at, data_source
                     ) VALUES (?1, '_agy_account:family@gmail.com', 'agy', ?2, 100, 10, 0, 0, 2, ?3, 100, 200, 's', ?4, 'agy_session')",
                    params![id, model, cost, hour + 60],
                )
                .unwrap();
            }
        }
        let buckets = collect_account_hourly_buckets(&db, "family@gmail.com", 35).unwrap();
        assert_eq!(buckets.len(), 1);
        let split = &buckets[0].bucket_usage;
        assert!((split[BUCKET_GEMINI].total_cost_usd - 0.10).abs() < 0.0001);
        assert!((split[BUCKET_THIRD_PARTY].total_cost_usd - 0.30).abs() < 0.0001);
        assert_eq!(split[BUCKET_THIRD_PARTY].request_count, 1);
        Ok(())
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

    fn low_quota_config() -> AgyFamilyConfig {
        AgyFamilyConfig {
            weekly_quota_pct_limit: None,
            low_quota_remaining_pct: Some(20.0),
            alert_cooldown_mins: 3,
            ..Default::default()
        }
    }

    fn quota_snapshot(remaining_pct: f64, resets_at: Option<&str>) -> FamilyLatestQuota {
        FamilyLatestQuota {
            tiers: vec![FamilyQuotaTier {
                name: "agy_third_party_weekly".into(),
                utilization: 100.0 - remaining_pct,
                remaining_pct,
                resets_at: resets_at.map(str::to_string),
            }],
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
        assert_eq!(bypass.len(), 4);
        assert!(bypass.iter().all(|alert| alert.kind != "low_quota"));
        for kind in ["daily_cost", "weekly_cost", "daily_tokens", "share_pct"] {
            assert!(
                bypass.iter().any(|alert| alert.kind == kind),
                "bypass must re-fire cooldown alert {kind}"
            );
        }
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
        assert_eq!(expired.len(), 4);
        assert!(expired.iter().all(|alert| alert.kind != "low_quota"));
    }

    #[test]
    fn low_quota_alert_fires_once_per_cycle_and_level() {
        let config = low_quota_config();
        let today = FamilySummary::default();
        let weekly = FamilySummary::default();
        let reset_one = "2026-12-20T03:24:19Z";
        let reset_two = "2026-12-27T03:24:19Z";
        let mut fired = HashMap::new();

        let low_quota = quota_snapshot(15.0, Some(reset_one));
        let first = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            None,
            Some(&low_quota),
            1000,
            &mut fired,
            false,
        );
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].severity, "warning");
        assert_eq!(
            first[0].key,
            format!("family:low_quota:agy_third_party_weekly:{reset_one}:low")
        );

        for bypass in [false, true] {
            let repeat = evaluate_alerts(
                &config,
                "family",
                &today,
                &weekly,
                None,
                Some(&low_quota),
                1000 + 10 * 60,
                &mut fired,
                bypass,
            );
            assert!(repeat.is_empty(), "bypass={bypass}");
        }

        let critical_quota = quota_snapshot(0.0, Some(reset_one));
        let critical = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            None,
            Some(&critical_quota),
            1001 + 10 * 60,
            &mut fired,
            true,
        );
        assert_eq!(critical.len(), 1);
        assert_eq!(critical[0].severity, "critical");
        assert_eq!(
            critical[0].key,
            format!("family:low_quota:agy_third_party_weekly:{reset_one}:critical")
        );
        let repeat_critical = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            None,
            Some(&critical_quota),
            1002 + 10 * 60,
            &mut fired,
            true,
        );
        assert!(repeat_critical.is_empty());

        let next_cycle = quota_snapshot(10.0, Some(reset_two));
        let reset_alert = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            None,
            Some(&next_cycle),
            1003 + 10 * 60,
            &mut fired,
            false,
        );
        assert_eq!(reset_alert.len(), 1);
        assert_eq!(reset_alert[0].severity, "warning");
        assert_eq!(
            reset_alert[0].key,
            format!("family:low_quota:agy_third_party_weekly:{reset_two}:low")
        );
    }

    #[test]
    fn low_quota_alert_without_reset_time_fires_once_per_utc_day() {
        let config = low_quota_config();
        let today = FamilySummary::default();
        let weekly = FamilySummary::default();
        let quota = quota_snapshot(15.0, None);
        let day_one = chrono::DateTime::parse_from_rfc3339("2026-12-16T12:00:00Z")
            .unwrap()
            .timestamp();
        let mut fired = HashMap::new();

        let first = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            None,
            Some(&quota),
            day_one,
            &mut fired,
            false,
        );
        assert_eq!(first.len(), 1);
        assert_eq!(
            first[0].key,
            "family:low_quota:agy_third_party_weekly:2026-12-16:low"
        );
        let same_day = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            None,
            Some(&quota),
            day_one + 3600,
            &mut fired,
            true,
        );
        assert!(same_day.is_empty());
        let next_day = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            None,
            Some(&quota),
            day_one + 86400,
            &mut fired,
            false,
        );
        assert_eq!(next_day.len(), 1);
        assert_eq!(
            next_day[0].key,
            "family:low_quota:agy_third_party_weekly:2026-12-17:low"
        );
    }

    #[test]
    fn alert_history_prunes_entries_older_than_eight_days() {
        let config = AgyFamilyConfig {
            weekly_quota_pct_limit: None,
            low_quota_remaining_pct: None,
            ..Default::default()
        };
        let today = FamilySummary::default();
        let weekly = FamilySummary::default();
        let now = 100 * 86400;
        let old = now - 9 * 86400;
        let recent = now - 86400;
        let mut fired = HashMap::from([("old".to_string(), old), ("recent".to_string(), recent)]);

        let alerts = evaluate_alerts(
            &config, "family", &today, &weekly, None, None, now, &mut fired, false,
        );

        assert!(alerts.is_empty());
        assert!(!fired.contains_key("old"));
        assert_eq!(fired.get("recent"), Some(&recent));
    }

    #[test]
    fn weekly_cost_and_share_alerts_follow_current_cycle() {
        let config = AgyFamilyConfig {
            daily_cost_limit_usd: None,
            weekly_cost_limit_usd: Some(200.0),
            daily_token_limit: None,
            share_pct_limit: Some(40.0),
            weekly_quota_pct_limit: None,
            low_quota_remaining_pct: None,
            ..Default::default()
        };
        let today = FamilySummary::default();
        let weekly = summary_with_mine(300.0, 0, 60.0, 600.0);
        let current_low = summary_with_mine(50.0, 0, 10.0, 100.0);
        let mut fired = HashMap::new();
        let low = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            Some(&current_low),
            None,
            1000,
            &mut fired,
            false,
        );
        assert!(low.is_empty());

        let current_high = summary_with_mine(250.0, 0, 50.0, 100.0);
        let high = evaluate_alerts(
            &config,
            "family",
            &today,
            &weekly,
            Some(&current_high),
            None,
            1001,
            &mut fired,
            false,
        );
        let kinds: HashSet<_> = high.iter().map(|alert| alert.kind.as_str()).collect();
        assert_eq!(high.len(), 2);
        assert!(kinds.contains("weekly_cost"));
        assert!(kinds.contains("share_pct"));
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

    #[allow(clippy::too_many_arguments)]
    fn insert_call_row(
        db: &Database,
        request_id: &str,
        provider: &str,
        session: &str,
        request_model: Option<&str>,
        input_tokens: i64,
        total_cost: &str,
        created_at: i64,
    ) {
        let conn = db.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO proxy_request_logs (
                request_id, provider_id, app_type, model, request_model, input_tokens, output_tokens,
                cache_read_tokens, cache_creation_tokens, input_token_semantics,
                total_cost_usd, latency_ms, status_code, session_id, created_at, data_source
             ) VALUES (?1, ?2, 'agy', 'gemini', ?3, ?4, 10, 0, 0, 2, ?5, 100, 200, ?6, ?7, 'agy_session')",
            params![request_id, provider, request_model, input_tokens, total_cost, session, created_at],
        )
        .unwrap();
    }

    fn test_family_config() -> AgyFamilyConfig {
        AgyFamilyConfig {
            enabled: true,
            server_url: "https://family.example".into(),
            member_id: "member-a".into(),
            tracked_accounts: vec!["family@gmail.com".into()],
            ..Default::default()
        }
    }

    #[test]
    fn collect_family_calls_selects_tracked_and_unattributed_only() {
        let db = Database::memory().unwrap();
        let now = now_secs();
        insert_call_row(
            &db,
            "r-tracked",
            "_agy_account:family@gmail.com",
            "s1",
            None,
            100,
            "0.01",
            now,
        );
        insert_call_row(
            &db,
            "r-unattributed",
            "_agy_session",
            "s2",
            None,
            200,
            "0.02",
            now,
        );
        insert_call_row(
            &db,
            "r-untracked",
            "_agy_account:personal@gmail.com",
            "s3",
            None,
            300,
            "0.03",
            now,
        );
        insert_call_row(
            &db,
            "r-keyprofile",
            "_agy_session",
            "s-key",
            None,
            400,
            "0.04",
            now,
        );
        insert_call_row(
            &db,
            "r-stack",
            "_agy_session",
            "s5",
            Some("ccs-work--deepseek-chat"),
            500,
            "0.05",
            now,
        );
        insert_call_row(
            &db,
            "r-old",
            "_agy_account:family@gmail.com",
            "s6",
            None,
            600,
            "0.06",
            now - 40 * 86400,
        );
        let key_profiles = HashSet::from(["s-key".to_string()]);
        let calls = collect_family_calls(
            &db,
            &["family@gmail.com".to_string()],
            LOOKBACK_DAYS,
            &key_profiles,
        )
        .unwrap();
        let by_request: HashMap<_, _> = calls.into_iter().collect();
        let tracked = by_request.get("r-tracked").expect("tracked call");
        assert_eq!(tracked.account_key.as_deref(), Some("family@gmail.com"));
        assert_eq!(tracked.input_tokens, 100);
        assert!((tracked.total_cost_usd - 0.01).abs() < 1e-9);
        assert_eq!(tracked.id.len(), 64);
        assert!(tracked.id.chars().all(|c| c.is_ascii_hexdigit()));
        let unattributed = by_request.get("r-unattributed").expect("unattributed call");
        assert_eq!(unattributed.account_key, None);
        assert!(!by_request.contains_key("r-untracked"));
        assert!(!by_request.contains_key("r-keyprofile"));
        assert!(!by_request.contains_key("r-stack"));
        assert!(!by_request.contains_key("r-old"));
    }

    #[test]
    fn collect_pending_calls_diffs_against_the_ledger() {
        let db = Database::memory().unwrap();
        let now = now_secs();
        let config = test_family_config();
        insert_call_row(
            &db,
            "r1",
            "_agy_account:family@gmail.com",
            "s1",
            None,
            100,
            "0.01",
            now,
        );
        insert_call_row(
            &db,
            "r2",
            "_agy_account:family@gmail.com",
            "s2",
            None,
            200,
            "0.02",
            now,
        );

        let first = collect_pending_calls(&db, &config, false).unwrap();
        assert_eq!(first.len(), 2);
        // Nothing was marked as sent yet: a second collect still returns everything.
        let second = collect_pending_calls(&db, &config, false).unwrap();
        assert_eq!(second.len(), 2);

        mark_calls_sent(&db, &config, &first).unwrap();
        let after_mark = collect_pending_calls(&db, &config, false).unwrap();
        assert!(after_mark.is_empty());

        // A counter correction changes the fingerprint and makes the row pending again.
        {
            let conn = db.conn.lock().unwrap();
            conn.execute(
                "UPDATE proxy_request_logs SET input_tokens = 150 WHERE request_id = 'r1'",
                [],
            )
            .unwrap();
        }
        let resent = collect_pending_calls(&db, &config, false).unwrap();
        assert_eq!(resent.len(), 1);
        assert_eq!(resent[0].0, "r1");
        assert_eq!(resent[0].1.input_tokens, 150);

        // Forced sync resends everything.
        let forced = collect_pending_calls(&db, &config, true).unwrap();
        assert_eq!(forced.len(), 2);
    }

    #[test]
    fn collect_pending_calls_drops_ledger_rows_for_vanished_requests() {
        let db = Database::memory().unwrap();
        let now = now_secs();
        let config = test_family_config();
        insert_call_row(
            &db,
            "r1",
            "_agy_account:family@gmail.com",
            "s1",
            None,
            100,
            "0.01",
            now,
        );
        let first = collect_pending_calls(&db, &config, false).unwrap();
        mark_calls_sent(&db, &config, &first).unwrap();
        {
            let conn = db.conn.lock().unwrap();
            conn.execute("DELETE FROM proxy_request_logs WHERE request_id = 'r1'", [])
                .unwrap();
        }
        collect_pending_calls(&db, &config, false).unwrap();
        let conn = db.conn.lock().unwrap();
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM agy_family_sent_calls", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(remaining, 0);
    }

    #[test]
    fn family_problem_state_reports_untracked_live_and_unattributed() {
        let db = Database::memory().unwrap();
        let now = now_secs();
        let config = test_family_config();
        insert_call_row(&db, "r1", "_agy_session", "s1", None, 100, "0.50", now);
        insert_call_row(
            &db,
            "r2",
            "_agy_session",
            "s2",
            Some("ccs-x--y"),
            100,
            "9.99",
            now,
        );
        let (problem, count, cost) =
            family_problem_state(&db, &config, Some("other@gmail.com")).unwrap();
        assert_eq!(count, 1);
        assert!((cost - 0.50).abs() < 1e-9);
        let problem = problem.expect("problem");
        assert!(problem.contains("未纳入"));
        assert!(!problem.contains("other@gmail.com"));
        assert!(problem.contains("1 次调用"));

        let (problem, _, _) = family_problem_state(&db, &config, Some("family@gmail.com")).unwrap();
        let problem = problem.expect("unattributed problem remains");
        assert!(!problem.contains("未纳入"));
        assert!(problem.contains("1 次调用"));

        let (problem, _, _) = family_problem_state(&db, &config, None).unwrap();
        assert!(problem.unwrap().contains("无法识别"));

        let disabled = AgyFamilyConfig::default();
        let (problem, count, cost) =
            family_problem_state(&db, &disabled, Some("family@gmail.com")).unwrap();
        assert_eq!((problem, count, cost), (None, 0, 0.0));
    }
}
