//! Factory 官方额度：`GET {api}/api/billing/limits`
//!
//! 回包：`{limits:{standard:{fiveHour?,weekly?,monthly?}, core?:{同上}},
//! extraUsageBalanceCents, extraUsageAllowed}`，每个窗口是
//! `{usedPercent, windowEnd}`，`windowEnd` 可能是 ISO 字符串、毫秒数或毫秒数字符串。
//! 标准额度映射到通用的 5 小时 / 每周 / 30 天三档；Droid Core 额度另起三档。
//! 额外用量余额（美分）大于 0 时放进 `extra_usage`（美元）。

use serde_json::Value;

use crate::services::subscription::{
    CredentialStatus, ExtraUsage, QuotaTier, SubscriptionQuota, TIER_FIVE_HOUR, TIER_SEVEN_DAY,
    TIER_THIRTY_DAY,
};

use super::QUOTA_TOOL;

pub const TIER_CORE_FIVE_HOUR: &str = "droid_core_five_hour";
pub const TIER_CORE_SEVEN_DAY: &str = "droid_core_seven_day";
pub const TIER_CORE_THIRTY_DAY: &str = "droid_core_30_day";

/// (回包里的窗口名, 标准档名, Droid Core 档名)
const WINDOWS: [(&str, &str, &str); 3] = [
    ("fiveHour", TIER_FIVE_HOUR, TIER_CORE_FIVE_HOUR),
    ("weekly", TIER_SEVEN_DAY, TIER_CORE_SEVEN_DAY),
    ("monthly", TIER_THIRTY_DAY, TIER_CORE_THIRTY_DAY),
];

/// `windowEnd` → ISO 8601（UTC，秒精度）。认不出时为 `None`。
pub(crate) fn window_end_iso(value: &Value) -> Option<String> {
    let ms = match value {
        Value::Number(number) => number.as_f64()?,
        Value::String(text) => {
            let text = text.trim();
            if text.is_empty() {
                return None;
            }
            match text.parse::<f64>() {
                Ok(number) => number,
                Err(_) => {
                    return chrono::DateTime::parse_from_rfc3339(text).ok().map(|date| {
                        date.with_timezone(&chrono::Utc)
                            .to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
                    })
                }
            }
        }
        _ => return None,
    };
    if !ms.is_finite() || ms <= 0.0 {
        return None;
    }
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms as i64)
        .map(|date| date.to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
}

fn window_tier(window: &Value, name: &str) -> Option<QuotaTier> {
    let used = window.get("usedPercent")?;
    let used = match used {
        Value::Number(number) => number.as_f64()?,
        Value::String(text) => text.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    if !used.is_finite() {
        return None;
    }
    Some(QuotaTier {
        name: name.to_string(),
        utilization: used.clamp(0.0, 100.0),
        resets_at: window.get("windowEnd").and_then(window_end_iso),
        pace_window: Default::default(),
        used_value_usd: None,
        max_value_usd: None,
    })
}

fn group_tiers(group: Option<&Value>, core: bool) -> Vec<QuotaTier> {
    let Some(group) = group.filter(|group| group.is_object()) else {
        return Vec::new();
    };
    WINDOWS
        .iter()
        .filter_map(|(key, standard, core_name)| {
            let window = group.get(*key)?;
            window_tier(window, if core { core_name } else { standard })
        })
        .collect()
}

/// 解析额度回包。没有 `limits.standard` 时报错（账号没有额度信息）。
pub(crate) fn parse_limits(body: &Value, queried_at: i64) -> Result<SubscriptionQuota, String> {
    let limits = body.get("limits");
    let standard = limits
        .and_then(|limits| limits.get("standard"))
        .filter(|standard| standard.is_object())
        .ok_or_else(|| "Factory: the account reported no limits".to_string())?;

    let mut tiers = group_tiers(Some(standard), false);
    tiers.extend(group_tiers(
        limits.and_then(|limits| limits.get("core")),
        true,
    ));

    let balance_cents = body
        .get("extraUsageBalanceCents")
        .and_then(Value::as_f64)
        .filter(|cents| cents.is_finite() && *cents > 0.0);
    let extra_usage = balance_cents.map(|cents| ExtraUsage {
        is_enabled: true,
        monthly_limit: None,
        used_credits: Some((cents / 100.0 * 100.0).round() / 100.0),
        utilization: None,
        currency: Some("USD".to_string()),
    });

    Ok(SubscriptionQuota {
        tool: QUOTA_TOOL.to_string(),
        credential_status: CredentialStatus::Valid,
        credential_message: None,
        success: true,
        tiers,
        extra_usage,
        reset_credits: None,
        credits_balance: None,
        plan_name: None,
        error: None,
        queried_at: Some(queried_at),
    })
}
