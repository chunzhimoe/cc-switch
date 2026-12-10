use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde_json::json;

use super::quota::{parse_limits, window_end_iso};
use super::*;

fn jwt(claims: serde_json::Value) -> String {
    format!(
        "{}.{}.sig",
        URL_SAFE_NO_PAD.encode(br#"{"alg":"none"}"#),
        URL_SAFE_NO_PAD.encode(serde_json::to_vec(&claims).unwrap())
    )
}

#[test]
fn limits_fixture_maps_to_quota_tiers() {
    let body = json!({
        "limits": {
            "standard": {
                "fiveHour": {"usedPercent": 42, "windowEnd": "2026-10-01T05:00:00Z"},
                "weekly": {"usedPercent": 10, "windowEnd": 1791763200000_i64},
                "monthly": {"usedPercent": 130, "windowEnd": "1793000000000"}
            },
            "core": {
                "fiveHour": {"usedPercent": 100, "windowEnd": "2026-10-01T05:00:00Z"}
            }
        },
        "extraUsageBalanceCents": 1250,
        "extraUsageAllowed": true
    });
    let quota = parse_limits(&body, 1_700_000_000_000).unwrap();
    assert!(quota.success);
    assert_eq!(quota.tool, "droid");
    assert_eq!(quota.queried_at, Some(1_700_000_000_000));

    let tiers: Vec<(&str, f64, Option<&str>)> = quota
        .tiers
        .iter()
        .map(|tier| {
            (
                tier.name.as_str(),
                tier.utilization,
                tier.resets_at.as_deref(),
            )
        })
        .collect();
    assert_eq!(
        tiers,
        vec![
            ("five_hour", 42.0, Some("2026-10-01T05:00:00Z")),
            ("seven_day", 10.0, Some("2026-10-12T00:00:00Z")),
            ("30_day", 100.0, Some("2026-10-26T07:33:20Z")),
            ("droid_core_five_hour", 100.0, Some("2026-10-01T05:00:00Z")),
        ]
    );

    let extra = quota.extra_usage.expect("extra usage balance");
    assert!(extra.is_enabled);
    assert_eq!(extra.used_credits, Some(12.5));
    assert_eq!(extra.currency.as_deref(), Some("USD"));
}

#[test]
fn limits_without_standard_is_an_error() {
    assert_eq!(
        parse_limits(&json!({"limits": {}}), 0).unwrap_err(),
        "Factory: the account reported no limits"
    );
    assert!(parse_limits(&json!({}), 0).is_err());
}

#[test]
fn zero_extra_balance_and_missing_windows_are_skipped() {
    let body = json!({
        "limits": {"standard": {"weekly": {"usedPercent": -5}}},
        "extraUsageBalanceCents": 0
    });
    let quota = parse_limits(&body, 0).unwrap();
    assert_eq!(quota.tiers.len(), 1);
    assert_eq!(quota.tiers[0].name, "seven_day");
    assert_eq!(quota.tiers[0].utilization, 0.0);
    assert_eq!(quota.tiers[0].resets_at, None);
    assert!(quota.extra_usage.is_none());
}

#[test]
fn window_end_accepts_iso_and_epoch_millis() {
    assert_eq!(
        window_end_iso(&json!("2026-10-01T05:00:00Z")).as_deref(),
        Some("2026-10-01T05:00:00Z")
    );
    assert_eq!(
        window_end_iso(&json!("2026-10-01T07:00:00+02:00")).as_deref(),
        Some("2026-10-01T05:00:00Z")
    );
    assert_eq!(
        window_end_iso(&json!(1791763200000_i64)).as_deref(),
        Some("2026-10-12T00:00:00Z")
    );
    assert_eq!(
        window_end_iso(&json!("1793000000000")).as_deref(),
        Some("2026-10-26T07:33:20Z")
    );
    assert_eq!(window_end_iso(&json!("")), None);
    assert_eq!(window_end_iso(&json!("soon")), None);
    assert_eq!(window_end_iso(&json!(null)), None);
    assert_eq!(window_end_iso(&json!(0)), None);
}

#[test]
fn jwt_exp_is_read_from_the_payload() {
    let token = jwt(json!({"exp": 1_700_000_000, "org_id": "org_1", "sub": "user_1"}));
    assert_eq!(jwt_exp_ms(&token), Some(1_700_000_000_000));
    assert_eq!(jwt_claim_text(&token, "org_id").as_deref(), Some("org_1"));
    assert_eq!(jwt_claim_text(&token, "external_org_id"), None);
    // 带填充的 payload 也认
    let padded = {
        let mut parts: Vec<String> = token.split('.').map(str::to_string).collect();
        parts[1].push_str("==");
        parts.join(".")
    };
    assert_eq!(jwt_exp_ms(&padded), Some(1_700_000_000_000));
    assert_eq!(jwt_exp_ms("not-a-jwt"), None);
    assert_eq!(jwt_exp_ms(&jwt(json!({"sub": "x"}))), None);
}

#[test]
fn factory_api_keys_are_detected() {
    assert_eq!(
        find_factory_api_key("fk-abcDEF_12-34").as_deref(),
        Some("fk-abcDEF_12-34")
    );
    assert_eq!(
        find_factory_api_key("export FACTORY_API_KEY=fk-1234567890abc\n").as_deref(),
        Some("fk-1234567890abc")
    );
    assert_eq!(find_factory_api_key("fk-short"), None);
    assert_eq!(find_factory_api_key("sk-1234567890abcdef"), None);
    assert_eq!(find_factory_api_key("xfk-1234567890"), None);
}

#[test]
fn key_fingerprint_is_stable_and_hides_the_key() {
    let key = "fk-1234567890abcdef";
    let fingerprint = key_fingerprint(key);
    assert_eq!(fingerprint.len(), 16);
    assert_eq!(fingerprint, key_fingerprint(key));
    assert!(!fingerprint.contains("1234567890"));
}

#[test]
fn whoami_fields_are_parsed() {
    let who = parse_whoami(&json!({
        "userId": "user_1",
        "orgId": "org_f",
        "email": "a@example.com",
        "region": "eu",
        "premBaseHostV2": null
    }));
    assert_eq!(
        who,
        WhoAmI {
            user_id: Some("user_1".into()),
            org_id: Some("org_f".into()),
            email: Some("a@example.com".into()),
            region: Some("eu".into()),
        }
    );
    assert_eq!(api_base(who.region.as_deref()), "https://api.eu.factory.ai");
    assert_eq!(api_base(None), "https://api.factory.ai");
}

#[test]
fn default_account_falls_back_to_the_earliest() {
    let data = |at: i64| AccountData {
        kind: FactoryAccountKind::ApiKey,
        email: None,
        user_id: None,
        workos_org_id: None,
        active_organization_id: None,
        region: None,
        access_token: None,
        refresh_token: None,
        expires_at: None,
        api_key: Some("fk-1234567890".into()),
        requires_reauth: false,
        authenticated_at: at,
    };
    let mut store = StoreFile::default();
    assert_eq!(effective_default(&store), None);
    store.accounts.insert("b".into(), data(2));
    store.accounts.insert("a".into(), data(3));
    assert_eq!(effective_default(&store).as_deref(), Some("b"));
    store.default_account_id = Some("a".into());
    assert_eq!(effective_default(&store).as_deref(), Some("a"));
    store.default_account_id = Some("gone".into());
    assert_eq!(effective_default(&store).as_deref(), Some("b"));
}

#[test]
fn store_round_trips_and_hides_nothing_unexpected() {
    let temp = tempfile::tempdir().unwrap();
    let manager = FactoryAccountManager::new(temp.path().to_path_buf());
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(async {
        let account = manager
            .insert_account(
                "apikey:test".into(),
                AccountData {
                    kind: FactoryAccountKind::ApiKey,
                    email: Some("a@example.com".into()),
                    user_id: None,
                    workos_org_id: None,
                    active_organization_id: None,
                    region: None,
                    access_token: None,
                    refresh_token: None,
                    expires_at: None,
                    api_key: Some("fk-1234567890".into()),
                    requires_reauth: false,
                    authenticated_at: 10,
                },
            )
            .await
            .unwrap();
        assert_eq!(account.label(), "a@example.com");
        let status = manager.status().await;
        assert_eq!(status.default_account_id.as_deref(), Some("apikey:test"));
    });

    let reloaded = FactoryAccountManager::new(temp.path().to_path_buf());
    runtime.block_on(async {
        let status = reloaded.status().await;
        assert_eq!(status.accounts.len(), 1);
        assert_eq!(status.accounts[0].kind, FactoryAccountKind::ApiKey);
        reloaded.remove("apikey:test").await.unwrap();
        assert!(reloaded.status().await.accounts.is_empty());
    });
    let raw = std::fs::read_to_string(temp.path().join(STORE_FILENAME)).unwrap();
    assert!(raw.contains("\"version\": 1"), "{raw}");
}
