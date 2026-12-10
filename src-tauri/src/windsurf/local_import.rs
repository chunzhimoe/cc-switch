use rusqlite::{Connection, OptionalExtension};
use serde_json::Value;

use crate::error::AppError;

use super::account::{upsert_account, WindsurfAccount};
use super::auth_write;
use super::paths;
use super::process;

const AUTH_STATUS_KEY: &str = "windsurfAuthStatus";
const EXTENSION_STATE_KEY: &str = "codeium.windsurf";
const DEVIN_SESSIONS_SECRET_KEY: &str =
    r#"secret://{"extensionId":"codeium.windsurf-auth","key":"windsurf_auth.sessions"}"#;
const DEVIN_API_SERVER_SECRET_KEY: &str =
    r#"secret://{"extensionId":"codeium.windsurf-auth","key":"windsurf_auth.apiServerUrl"}"#;
const DEVIN_EXTENSION_STATE_KEY: &str = "codeium.windsurf-auth";
const MAX_AUTH_STATUS_BYTES: usize = 16 * 1024 * 1024;
const DEFAULT_DEVIN_API_SERVER_URL: &str = "https://server.self-serve.windsurf.com";

struct DevinLocalSession {
    access_token: String,
    account_label: Option<String>,
    email: Option<String>,
    api_server_url: Option<String>,
}

pub fn read_local_auth_status() -> Result<Option<Value>, AppError> {
    let db_path = paths::state_db_path()?;
    if !db_path.exists() {
        return Ok(None);
    }

    let conn = Connection::open(&db_path).map_err(|error| AppError::Database(error.to_string()))?;
    let raw: Option<String> = conn
        .query_row(
            "SELECT value FROM ItemTable WHERE key = ?1",
            [AUTH_STATUS_KEY],
            |row| row.get(0),
        )
        .optional()
        .map_err(|error| AppError::Database(error.to_string()))?;
    let Some(raw) = raw else {
        return Ok(None);
    };
    if raw.len() > MAX_AUTH_STATUS_BYTES {
        return Err(AppError::InvalidInput(
            "Windsurf auth status exceeds the supported size".to_string(),
        ));
    }
    let value: Value =
        serde_json::from_str(&raw).map_err(|error| AppError::json(&db_path, error))?;
    if !value.is_object() {
        return Err(AppError::InvalidInput(
            "Windsurf auth status must be a JSON object".to_string(),
        ));
    }
    Ok(Some(value))
}

pub fn import_local_account() -> Result<WindsurfAccount, AppError> {
    let auth_status_result = read_local_auth_status();
    if let Some(session) = read_devin_local_session() {
        let auth_status_is_current = auth_status_result
            .as_ref()
            .ok()
            .and_then(|value| value.as_ref())
            .and_then(|value| value.get("apiKey"))
            .and_then(Value::as_str)
            .is_some_and(|token| token == session.access_token);
        if !auth_status_is_current {
            return upsert_account(account_from_devin_local_session(session));
        }
    }

    let auth_status = auth_status_result?.ok_or_else(|| {
        AppError::localized(
            "windsurf.local_auth_missing",
            "未在本机 Windsurf/Devin 客户端中找到登录信息",
            "No local Windsurf/Devin authentication was found",
        )
    })?;
    let object = auth_status.as_object().ok_or_else(|| {
        AppError::InvalidInput("Windsurf auth status must be an object".to_string())
    })?;
    let api_key = first_string(object, &["apiKey", "api_key"]).ok_or_else(|| {
        AppError::localized(
            "windsurf.local_token_missing",
            "本机 Windsurf 登录信息缺少 apiKey",
            "The local Windsurf authentication does not contain an apiKey",
        )
    })?;
    let session_token = first_string(object, &["sessionToken", "session_token"])
        .filter(|token| token.starts_with("devin-session-token$"))
        .or_else(|| {
            api_key
                .starts_with("devin-session-token$")
                .then(|| api_key.clone())
        });
    let auth_method = first_string(object, &["authMethod", "auth_method"]);
    let is_auth1 = session_token.is_some()
        || auth_method
            .as_deref()
            .is_some_and(|value| value.eq_ignore_ascii_case("auth1"));
    let extension_hint = read_extension_state().unwrap_or_default();
    let user = object.get("user").and_then(Value::as_object);
    let email = first_string(object, &["email"])
        .or_else(|| user.and_then(|value| first_string(value, &["email"])))
        .or_else(|| first_string(&extension_hint, &["lastLoginEmail"]));
    let name = first_string(object, &["name"])
        .or_else(|| user.and_then(|value| first_string(value, &["name"])))
        .or_else(|| email.clone());
    let label = name
        .clone()
        .or_else(|| email.clone())
        .unwrap_or_else(|| "Windsurf Account".to_string());
    let now = chrono::Utc::now().timestamp();

    let account = WindsurfAccount {
        id: String::new(),
        github_login: label,
        github_id: 0,
        github_name: name,
        github_email: email,
        tags: None,
        github_access_token: session_token.clone().unwrap_or_default(),
        copilot_token: String::new(),
        windsurf_api_key: Some(api_key),
        windsurf_api_server_url: first_string(object, &["apiServerUrl", "api_server_url"]),
        windsurf_auth_token: session_token.clone(),
        windsurf_user_status: object.get("userStatus").cloned(),
        windsurf_plan_status: object.get("planStatus").cloned(),
        windsurf_auth_status_raw: Some(auth_status.clone()),
        quota_query_last_error: None,
        quota_query_last_error_at: None,
        usage_updated_at: None,
        windsurf_token_type: Some(if is_auth1 {
            "devin-session".to_string()
        } else {
            "firebase".to_string()
        }),
        devin_auth1_token: first_string(object, &["auth1Token", "auth1_token"]),
        devin_account_id: first_string(object, &["accountId", "account_id"]),
        devin_org_id: first_string(object, &["primaryOrgId", "orgId", "org_id"]),
        devin_session_token: session_token,
        devin_user_status_proto_b64: first_string(object, &["userStatusProtoBinaryBase64"]),
        created_at: now,
        last_used: now,
    };
    upsert_account(account)
}

fn account_from_devin_local_session(session: DevinLocalSession) -> WindsurfAccount {
    let now = chrono::Utc::now().timestamp();
    let access_token = session.access_token;
    let api_server_url = session
        .api_server_url
        .unwrap_or_else(|| DEFAULT_DEVIN_API_SERVER_URL.to_string());
    let email = session.email;
    let display = session
        .account_label
        .clone()
        .or_else(|| email.clone())
        .unwrap_or_else(|| "Windsurf Account".to_string());
    let login = email
        .as_deref()
        .and_then(|value| value.split('@').next())
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| display.clone());

    let mut auth_status = serde_json::json!({
        "apiKey": access_token.clone(),
        "sessionToken": access_token.clone(),
        "authMethod": "auth1",
        "apiServerUrl": api_server_url.clone(),
        "status": "SignedIn",
        "name": display.clone(),
        "timestamp": chrono::Utc::now().timestamp_millis(),
    });
    if let Some(object) = auth_status.as_object_mut() {
        if let Some(email) = &email {
            object.insert("email".to_string(), Value::String(email.clone()));
            object.insert(
                "user".to_string(),
                serde_json::json!({
                    "name": display.clone(),
                    "email": email,
                }),
            );
        } else {
            object.insert(
                "user".to_string(),
                serde_json::json!({
                    "name": display.clone(),
                }),
            );
        }
    }

    WindsurfAccount {
        id: String::new(),
        github_login: login,
        github_id: 0,
        github_name: Some(display),
        github_email: email,
        tags: None,
        github_access_token: access_token.clone(),
        copilot_token: String::new(),
        windsurf_api_key: Some(access_token.clone()),
        windsurf_api_server_url: Some(api_server_url),
        windsurf_auth_token: Some(access_token.clone()),
        windsurf_user_status: None,
        windsurf_plan_status: None,
        windsurf_auth_status_raw: Some(auth_status),
        quota_query_last_error: None,
        quota_query_last_error_at: None,
        usage_updated_at: None,
        windsurf_token_type: Some("devin-session".to_string()),
        devin_auth1_token: None,
        devin_account_id: None,
        devin_org_id: None,
        devin_session_token: Some(access_token),
        devin_user_status_proto_b64: None,
        created_at: now,
        last_used: now,
    }
}

fn read_devin_local_session() -> Option<DevinLocalSession> {
    let db_path = paths::state_db_path().ok()?;
    if !db_path.is_file() {
        return None;
    }
    let profile_dir = paths::user_data_dir().ok()?;
    let conn = Connection::open(&db_path).ok()?;
    let encrypted_sessions: String = conn
        .query_row(
            "SELECT value FROM ItemTable WHERE key = ?1",
            [DEVIN_SESSIONS_SECRET_KEY],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten()?;

    let launch_path = match process::detect_and_save_launch_path(false) {
        Ok(Some(path)) => path,
        Ok(None) => {
            log::warn!("Unable to resolve the Devin/Windsurf app path for local import");
            return None;
        }
        Err(error) => {
            log::warn!("Unable to resolve the Devin/Windsurf app path: {error}");
            return None;
        }
    };
    let context = match auth_write::prepare_encryption_context(&profile_dir, &launch_path) {
        Ok(context) => context,
        Err(error) => {
            log::warn!("Unable to read Windsurf/Devin SecretStorage key: {error}");
            return None;
        }
    };
    let plain = match auth_write::decrypt_encrypted_buffer_json(&encrypted_sessions, &context) {
        Ok(plain) => plain,
        Err(error) => {
            log::warn!("Unable to decrypt Devin auth-extension session secret: {error}");
            return None;
        }
    };
    let sessions: Value = serde_json::from_slice(&plain).ok()?;
    let first = sessions.as_array()?.first()?;
    let access_token = first
        .get("accessToken")
        .and_then(Value::as_str)?
        .trim()
        .to_string();
    if !access_token.starts_with("devin-session-token$") {
        return None;
    }
    let account_label = first
        .pointer("/account/label")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string);
    let state = read_extension_state_from(&conn, DEVIN_EXTENSION_STATE_KEY).unwrap_or_default();
    let email = state
        .get("lastLoginEmail")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string);
    let api_server_url = read_devin_api_server_url(&conn, &context).or_else(|| {
        state
            .get("apiServerUrl")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(ToString::to_string)
    });

    Some(DevinLocalSession {
        access_token,
        account_label,
        email,
        api_server_url,
    })
}

fn read_devin_api_server_url(
    conn: &Connection,
    context: &auth_write::EncryptionContext,
) -> Option<String> {
    let raw: String = conn
        .query_row(
            "SELECT value FROM ItemTable WHERE key = ?1",
            [DEVIN_API_SERVER_SECRET_KEY],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten()?;
    let plain = auth_write::decrypt_encrypted_buffer_json(&raw, context).ok()?;
    let value = std::str::from_utf8(&plain).ok()?.trim();
    (!value.is_empty()).then(|| value.to_string())
}

fn read_extension_state() -> Result<serde_json::Map<String, Value>, AppError> {
    let db_path = paths::state_db_path()?;
    let conn = Connection::open(&db_path).map_err(|error| AppError::Database(error.to_string()))?;
    read_extension_state_from(&conn, EXTENSION_STATE_KEY)
}

fn read_extension_state_from(
    conn: &Connection,
    key: &str,
) -> Result<serde_json::Map<String, Value>, AppError> {
    let raw: Option<String> = conn
        .query_row("SELECT value FROM ItemTable WHERE key = ?1", [key], |row| {
            row.get(0)
        })
        .optional()
        .map_err(|error| AppError::Database(error.to_string()))?;
    Ok(raw
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default())
}

fn first_string(object: &serde_json::Map<String, Value>, keys: &[&str]) -> Option<String> {
    keys.iter()
        .find_map(|key| object.get(*key).and_then(Value::as_str))
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn devin_local_session_builds_clean_devin_account() {
        let account = account_from_devin_local_session(DevinLocalSession {
            access_token: "devin-session-token$local-test".to_string(),
            account_label: Some("devin.user@example.test".to_string()),
            email: Some("devin.user@example.test".to_string()),
            api_server_url: Some("https://server.self-serve.windsurf.com".to_string()),
        });

        assert_eq!(account.github_login, "devin.user");
        assert_eq!(
            account.github_email.as_deref(),
            Some("devin.user@example.test")
        );
        assert_eq!(
            account.windsurf_token_type.as_deref(),
            Some("devin-session")
        );
        assert_eq!(
            account.devin_session_token.as_deref(),
            Some("devin-session-token$local-test")
        );
        assert_eq!(
            account.windsurf_api_server_url.as_deref(),
            Some("https://server.self-serve.windsurf.com")
        );

        let raw = account
            .windsurf_auth_status_raw
            .as_ref()
            .expect("auth status");
        assert_eq!(raw.get("status").and_then(Value::as_str), Some("SignedIn"));
        assert_eq!(
            raw.get("apiKey").and_then(Value::as_str),
            Some("devin-session-token$local-test")
        );
        assert!(raw.get("userStatusProtoBinaryBase64").is_none());
    }
}
