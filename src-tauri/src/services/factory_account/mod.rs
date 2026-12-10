//! Factory（Droid）官方账号：在 CC Switch 里登录、保存、续期，并查官方额度。
//!
//! - 登录走 Droid 自己用的 WorkOS 设备码流程（`client_id` 与 Droid CLI 相同）：
//!   `POST /authorize/device` 拿用户码，用户在浏览器授权后 `POST /authenticate` 换令牌。
//!   也可以直接加 Factory API Key（`fk-` 开头），API Key 不续期、不带组织头。
//! - 账号表存在 CC Switch 配置目录的 `factory_accounts.json`（0600，不随云同步），
//!   令牌只在这里，不写进 Droid 的 `~/.factory`，也不进日志。
//! - WorkOS 的 refresh token 一次性：续期用一把锁串起来，拿到新的 refresh token 立刻替换。
//!   只有 4xx（429 除外）才算登录失效；网络错误、5xx 保留旧令牌，下次再试。
//! - 额度：`GET {api}/api/billing/limits`（见 [`quota`]）。EU 区域的账号走 `api.eu.factory.ai`。

mod quota;
#[cfg(test)]
mod tests;

pub use quota::{TIER_CORE_FIVE_HOUR, TIER_CORE_SEVEN_DAY, TIER_CORE_THIRTY_DAY};

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Mutex;

use crate::services::subscription::{CredentialStatus, SubscriptionQuota};

const STORE_FILENAME: &str = "factory_accounts.json";
const STORE_VERSION: u32 = 1;

const WORKOS_BASE: &str = "https://api.workos.com/user_management";
/// Droid CLI 的 WorkOS client_id
const WORKOS_CLIENT_ID: &str = "client_01HNM792M5G5G1A2THWPXKFMXB";
const DEVICE_GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:device_code";

const API_BASE_US: &str = "https://api.factory.ai";
const API_BASE_EU: &str = "https://api.eu.factory.ai";
/// 和 Droid CLI 发的版本号保持一致，服务端按它判断客户端
const CLI_VERSION: &str = "1.24.0";

/// 令牌离过期不到这么久就先续期
const REFRESH_MARGIN_MS: i64 = 2 * 60 * 1000;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_BODY: usize = 256 * 1024;
/// 设备码登录最短也等这么久（WorkOS 给的 `expires_in` 更长时按它）
const MIN_LOGIN_WINDOW_SECS: u64 = 300;
const LOGIN_GRACE_SECS: u64 = 30;

/// `SubscriptionQuota.tool`：Droid 的官方额度
pub const QUOTA_TOOL: &str = "droid";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FactoryAccountKind {
    /// WorkOS 设备码登录
    Oauth,
    /// Factory API Key（`fk-…`）
    ApiKey,
}

/// 账号表里的一条。令牌字段不实现 Debug，免得被打进日志。
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AccountData {
    kind: FactoryAccountKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    user_id: Option<String>,
    /// WorkOS 组织（令牌的作用域）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    workos_org_id: Option<String>,
    /// whoami 返回的 Factory 组织 ID，请求时放进 `X-Factory-Org-Id`
    #[serde(default, skip_serializing_if = "Option::is_none")]
    active_organization_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    region: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    access_token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    refresh_token: Option<String>,
    /// access token 到期时刻（毫秒，取自 JWT 的 `exp`）
    #[serde(default, skip_serializing_if = "Option::is_none")]
    expires_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    api_key: Option<String>,
    /// refresh token 被拒：要重新登录
    #[serde(default)]
    requires_reauth: bool,
    /// 添加时间（秒）
    authenticated_at: i64,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoreFile {
    #[serde(default)]
    version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    default_account_id: Option<String>,
    #[serde(default)]
    accounts: BTreeMap<String, AccountData>,
}

#[derive(Debug, Clone, Serialize)]
pub struct FactoryAccount {
    pub id: String,
    pub kind: FactoryAccountKind,
    pub email: Option<String>,
    pub user_id: Option<String>,
    pub region: Option<String>,
    pub authenticated_at: i64,
    pub requires_reauth: bool,
}

impl FactoryAccount {
    /// 界面上显示的名字：邮箱 > 用户 ID > 账号 ID
    pub fn label(&self) -> String {
        self.email
            .clone()
            .or_else(|| self.user_id.clone())
            .unwrap_or_else(|| self.id.clone())
    }

    fn from_data(id: &str, data: &AccountData) -> Self {
        Self {
            id: id.to_string(),
            kind: data.kind,
            email: data.email.clone(),
            user_id: data.user_id.clone(),
            region: data.region.clone(),
            authenticated_at: data.authenticated_at,
            requires_reauth: data.requires_reauth,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct FactoryAccountStatus {
    pub accounts: Vec<FactoryAccount>,
    /// 查 Droid 官方额度时用的账号；没设过时是最早添加的那个
    pub default_account_id: Option<String>,
}

pub struct LoginStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

struct PendingLogin {
    interval: Duration,
    next_poll_at: Instant,
    deadline: Instant,
}

/// 发请求用的凭据
struct Auth {
    token: String,
    org_id: Option<String>,
    base: &'static str,
    kind: FactoryAccountKind,
}

enum AuthError {
    NotFound,
    Reauth,
    Transient(String),
}

pub struct FactoryAccountManager {
    path: PathBuf,
    /// 账号表；所有改动在这把锁里读改写
    store: Mutex<StoreFile>,
    pending: Mutex<HashMap<String, PendingLogin>>,
    /// refresh token 一次性：同一时刻只允许一次续期
    refresh_lock: Mutex<()>,
}

impl FactoryAccountManager {
    pub fn new(data_dir: PathBuf) -> Self {
        let path = data_dir.join(STORE_FILENAME);
        let store = crate::config::load_json_or_set_aside(&path, "FactoryAccount");
        Self {
            path,
            store: Mutex::new(store),
            pending: Mutex::new(HashMap::new()),
            refresh_lock: Mutex::new(()),
        }
    }

    // ---------- 状态 ----------

    pub async fn status(&self) -> FactoryAccountStatus {
        let store = self.store.lock().await;
        FactoryAccountStatus {
            accounts: sorted_accounts(&store),
            default_account_id: effective_default(&store),
        }
    }

    pub async fn default_account_id(&self) -> Option<String> {
        effective_default(&*self.store.lock().await)
    }

    pub async fn get(&self, id: &str) -> Option<FactoryAccount> {
        let store = self.store.lock().await;
        store
            .accounts
            .get(id)
            .map(|data| FactoryAccount::from_data(id, data))
    }

    pub async fn set_default(&self, id: &str) -> Result<(), String> {
        let mut store = self.store.lock().await;
        if !store.accounts.contains_key(id) {
            return Err(format!("Factory account not found: {id}"));
        }
        store.default_account_id = Some(id.to_string());
        self.persist(&store)
    }

    /// 只删 CC Switch 里的副本，不吊销令牌、不动 Droid 自己的登录
    pub async fn remove(&self, id: &str) -> Result<(), String> {
        let mut store = self.store.lock().await;
        if store.accounts.remove(id).is_none() {
            return Ok(());
        }
        if store.default_account_id.as_deref() == Some(id) {
            store.default_account_id = None;
        }
        self.persist(&store)
    }

    pub async fn remove_all(&self) -> Result<(), String> {
        let mut store = self.store.lock().await;
        store.accounts.clear();
        store.default_account_id = None;
        self.persist(&store)
    }

    // ---------- 设备码登录 ----------

    pub async fn start_login(&self) -> Result<LoginStart, String> {
        let (status, value) =
            workos_post("/authorize/device", &[("client_id", WORKOS_CLIENT_ID)]).await?;
        if !status.is_success() {
            return Err(oauth_failure(
                "Factory sign-in could not start",
                status,
                &value,
            ));
        }
        let device_code = text_at(&value, &["device_code"])
            .ok_or_else(|| "Factory sign-in could not start: no device code".to_string())?;
        let user_code = text_at(&value, &["user_code"]).unwrap_or_default();
        let verification_uri = text_at(&value, &["verification_uri_complete", "verification_uri"])
            .ok_or_else(|| "Factory sign-in could not start: no verification URL".to_string())?;
        let interval = value
            .get("interval")
            .and_then(Value::as_u64)
            .unwrap_or(5)
            .max(1);
        let expires_in = value
            .get("expires_in")
            .and_then(Value::as_u64)
            .unwrap_or(MIN_LOGIN_WINDOW_SECS)
            .max(MIN_LOGIN_WINDOW_SECS)
            + LOGIN_GRACE_SECS;

        let now = Instant::now();
        let mut pending = self.pending.lock().await;
        pending.retain(|_, flow| flow.deadline > now);
        pending.insert(
            device_code.clone(),
            PendingLogin {
                interval: Duration::from_secs(interval),
                next_poll_at: now,
                deadline: now + Duration::from_secs(expires_in),
            },
        );
        Ok(LoginStart {
            device_code,
            user_code,
            verification_uri,
            expires_in,
            interval,
        })
    }

    pub async fn cancel_login(&self, device_code: &str) -> bool {
        self.pending.lock().await.remove(device_code).is_some()
    }

    /// 问一次登录有没有完成。还在等用户授权时返回 `Ok(None)`。
    pub async fn poll_login(&self, device_code: &str) -> Result<Option<FactoryAccount>, String> {
        {
            let mut pending = self.pending.lock().await;
            let Some(flow) = pending.get(device_code) else {
                return Err(
                    "This Factory sign-in was cancelled or has expired. Please try again."
                        .to_string(),
                );
            };
            let now = Instant::now();
            if now >= flow.deadline {
                pending.remove(device_code);
                return Err("The Factory sign-in code has expired. Please try again.".to_string());
            }
            // 前端轮询比 WorkOS 要求的间隔还密时，这次不发请求
            if now < flow.next_poll_at {
                return Ok(None);
            }
        }

        let form = [
            ("grant_type", DEVICE_GRANT_TYPE),
            ("device_code", device_code),
            ("client_id", WORKOS_CLIENT_ID),
        ];
        let (status, value) = match workos_post("/authenticate", &form).await {
            Ok(response) => response,
            Err(error) => {
                // 网络抖一下不算登录失败，下次再问
                log::warn!("[FactoryAccount] 轮询登录结果失败: {error}");
                self.schedule_next_poll(device_code, false).await;
                return Ok(None);
            }
        };

        if status.is_success() {
            if let Some(tokens) = TokenSet::from_value(&value) {
                // 已经被取消的登录不收录
                if self.pending.lock().await.remove(device_code).is_none() {
                    return Ok(None);
                }
                return self.complete_oauth_login(tokens).await.map(Some);
            }
        }

        match value.get("error").and_then(Value::as_str) {
            Some("authorization_pending") => {
                self.schedule_next_poll(device_code, false).await;
                Ok(None)
            }
            Some("slow_down") => {
                self.schedule_next_poll(device_code, true).await;
                Ok(None)
            }
            Some("expired_token") => {
                self.pending.lock().await.remove(device_code);
                Err("The Factory sign-in code has expired. Please try again.".to_string())
            }
            Some("access_denied") => {
                self.pending.lock().await.remove(device_code);
                Err("Factory sign-in was denied in the browser.".to_string())
            }
            None if status.is_server_error()
                || status == reqwest::StatusCode::TOO_MANY_REQUESTS =>
            {
                self.schedule_next_poll(device_code, true).await;
                Ok(None)
            }
            _ => {
                self.pending.lock().await.remove(device_code);
                Err(oauth_failure("Factory sign-in failed", status, &value))
            }
        }
    }

    async fn schedule_next_poll(&self, device_code: &str, slow_down: bool) {
        let mut pending = self.pending.lock().await;
        if let Some(flow) = pending.get_mut(device_code) {
            if slow_down {
                flow.interval += Duration::from_secs(1);
            }
            flow.next_poll_at = Instant::now() + flow.interval;
        }
    }

    async fn complete_oauth_login(&self, tokens: TokenSet) -> Result<FactoryAccount, String> {
        let mut tokens = tokens;
        let mut workos_org = tokens
            .organization_id
            .clone()
            .or_else(|| jwt_claim_text(&tokens.access_token, "org_id"));

        // 令牌不在任何组织里：问 Factory 这个人属于哪些组织，续期一次进到第一个组织
        if workos_org.is_none() && jwt_claim_text(&tokens.access_token, "external_org_id").is_none()
        {
            match fetch_workos_org_ids(&tokens.access_token).await {
                Ok(ids) => {
                    if let (Some(first), Some(refresh)) =
                        (ids.into_iter().next(), tokens.refresh_token.clone())
                    {
                        match refresh_tokens(&refresh, Some(&first)).await {
                            Ok(next) => {
                                tokens.access_token = next.access_token;
                                if next.refresh_token.is_some() {
                                    tokens.refresh_token = next.refresh_token;
                                }
                                workos_org = next.organization_id.or(Some(first));
                            }
                            Err(error) => {
                                log::warn!("[FactoryAccount] 进入组织失败: {}", error.message());
                            }
                        }
                    }
                }
                Err(error) => log::warn!("[FactoryAccount] 查询组织失败: {error}"),
            }
        }

        let who = match whoami(&tokens.access_token, None, API_BASE_US).await {
            Ok(who) => who,
            Err(error) => {
                log::warn!("[FactoryAccount] whoami 失败: {error}");
                WhoAmI::default()
            }
        };

        let user_id = tokens
            .user_id
            .clone()
            .or_else(|| who.user_id.clone())
            .or_else(|| jwt_claim_text(&tokens.access_token, "sub"));
        let email = tokens.email.clone().or_else(|| who.email.clone());
        let id = user_id
            .clone()
            .or_else(|| email.clone())
            .ok_or_else(|| "Factory did not return an account identity".to_string())?;

        let data = AccountData {
            kind: FactoryAccountKind::Oauth,
            email,
            user_id,
            workos_org_id: workos_org,
            active_organization_id: who.org_id.clone(),
            region: who.region.clone(),
            expires_at: jwt_exp_ms(&tokens.access_token),
            access_token: Some(tokens.access_token),
            refresh_token: tokens.refresh_token,
            api_key: None,
            requires_reauth: false,
            authenticated_at: chrono::Utc::now().timestamp(),
        };
        self.insert_account(id, data).await
    }

    // ---------- API Key ----------

    /// 加一个 Factory API Key：从粘贴的文本里认出 `fk-…`，whoami 一次拿邮箱和区域。
    pub async fn add_api_key(&self, input: &str) -> Result<FactoryAccount, String> {
        let key = find_factory_api_key(input)
            .ok_or_else(|| "That doesn't look like a Factory API key (fk-…)".to_string())?;
        let who = whoami(&key, None, API_BASE_US).await?;
        let id = format!("apikey:{}", key_fingerprint(&key));
        let data = AccountData {
            kind: FactoryAccountKind::ApiKey,
            email: who.email,
            user_id: who.user_id,
            workos_org_id: None,
            // API Key 自带组织，不发组织头
            active_organization_id: None,
            region: who.region,
            access_token: None,
            refresh_token: None,
            expires_at: None,
            api_key: Some(key),
            requires_reauth: false,
            authenticated_at: chrono::Utc::now().timestamp(),
        };
        self.insert_account(id, data).await
    }

    async fn insert_account(
        &self,
        id: String,
        data: AccountData,
    ) -> Result<FactoryAccount, String> {
        let mut store = self.store.lock().await;
        // 同一个号重新登录：保留最初的添加时间
        let data = match store.accounts.get(&id) {
            Some(existing) => AccountData {
                authenticated_at: existing.authenticated_at,
                ..data
            },
            None => data,
        };
        let account = FactoryAccount::from_data(&id, &data);
        store.accounts.insert(id.clone(), data);
        if effective_default(&store).is_none() {
            store.default_account_id = Some(id);
        }
        self.persist(&store)?;
        Ok(account)
    }

    // ---------- 令牌 ----------

    async fn auth_for(&self, id: &str, force_refresh: bool) -> Result<Auth, AuthError> {
        let _refresh_guard = self.refresh_lock.lock().await;
        let snapshot = {
            let store = self.store.lock().await;
            store.accounts.get(id).cloned()
        }
        .ok_or(AuthError::NotFound)?;
        let base = api_base(snapshot.region.as_deref());

        if snapshot.kind == FactoryAccountKind::ApiKey {
            let key = snapshot.api_key.clone().ok_or(AuthError::Reauth)?;
            return Ok(Auth {
                token: key,
                org_id: None,
                base,
                kind: FactoryAccountKind::ApiKey,
            });
        }

        if snapshot.requires_reauth {
            return Err(AuthError::Reauth);
        }
        let access = snapshot.access_token.clone().ok_or(AuthError::Reauth)?;
        let now = chrono::Utc::now().timestamp_millis();
        let fresh = snapshot
            .expires_at
            .is_none_or(|expires_at| now < expires_at - REFRESH_MARGIN_MS);
        let current = Auth {
            token: access,
            org_id: snapshot.active_organization_id.clone(),
            base,
            kind: FactoryAccountKind::Oauth,
        };
        if fresh && !force_refresh {
            return Ok(current);
        }
        let Some(refresh) = snapshot.refresh_token.clone() else {
            let expired = snapshot
                .expires_at
                .is_some_and(|expires_at| now >= expires_at);
            return if expired {
                Err(AuthError::Reauth)
            } else {
                Ok(current)
            };
        };

        match refresh_tokens(&refresh, None).await {
            Ok(next) => {
                let mut store = self.store.lock().await;
                let Some(entry) = store.accounts.get_mut(id) else {
                    return Err(AuthError::NotFound);
                };
                entry.expires_at = jwt_exp_ms(&next.access_token);
                entry.access_token = Some(next.access_token.clone());
                if next.refresh_token.is_some() {
                    entry.refresh_token = next.refresh_token.clone();
                }
                if next.organization_id.is_some() {
                    entry.workos_org_id = next.organization_id.clone();
                }
                if let Err(error) = self.persist(&store) {
                    // 新的 refresh token 没存下来，下次续期可能失败；这次照样用新令牌
                    log::warn!("[FactoryAccount] 保存续期后的令牌失败: {error}");
                }
                Ok(Auth {
                    token: next.access_token,
                    ..current
                })
            }
            Err(RefreshError::Rejected(message)) => {
                log::warn!("[FactoryAccount] refresh token 被拒，需要重新登录: {message}");
                let mut store = self.store.lock().await;
                if let Some(entry) = store.accounts.get_mut(id) {
                    entry.requires_reauth = true;
                }
                if let Err(error) = self.persist(&store) {
                    log::warn!("[FactoryAccount] 保存账号状态失败: {error}");
                }
                Err(AuthError::Reauth)
            }
            Err(RefreshError::Transient(message)) => {
                // 网络或服务端问题：先用旧令牌，过期了就让这次查询报瞬时失败
                log::warn!("[FactoryAccount] 续期失败（稍后重试）: {message}");
                let expired = snapshot
                    .expires_at
                    .is_some_and(|expires_at| now >= expires_at);
                if expired {
                    Err(AuthError::Transient(message))
                } else {
                    Ok(current)
                }
            }
        }
    }

    /// 组织不可访问时：清掉记着的 Factory 组织，whoami 一次换成现在的
    async fn reset_active_org(&self, id: &str, auth: &Auth) -> Option<String> {
        let who = match whoami(&auth.token, None, auth.base).await {
            Ok(who) => who,
            Err(error) => {
                log::warn!("[FactoryAccount] 重新获取组织失败: {error}");
                WhoAmI::default()
            }
        };
        let mut store = self.store.lock().await;
        if let Some(entry) = store.accounts.get_mut(id) {
            entry.active_organization_id = who.org_id.clone();
            if who.region.is_some() {
                entry.region = who.region.clone();
            }
        }
        if let Err(error) = self.persist(&store) {
            log::warn!("[FactoryAccount] 保存组织失败: {error}");
        }
        who.org_id
    }

    // ---------- 额度 ----------

    /// 查一个账号（不传时用默认账号）的 Factory 额度。
    /// `Err` 只用于瞬时传输失败；登录失效、HTTP 错误都折叠成 `success: false`。
    pub async fn quota(&self, account_id: Option<&str>) -> Result<SubscriptionQuota, String> {
        let id = match account_id.map(str::to_string) {
            Some(id) => id,
            None => match self.default_account_id().await {
                Some(id) => id,
                None => return Ok(SubscriptionQuota::not_found(QUOTA_TOOL)),
            },
        };
        let mut auth = match self.auth_for(&id, false).await {
            Ok(auth) => auth,
            Err(AuthError::NotFound) => return Ok(SubscriptionQuota::not_found(QUOTA_TOOL)),
            Err(AuthError::Reauth) => return Ok(reauth_quota()),
            Err(AuthError::Transient(message)) => return Err(message),
        };

        let mut retried_auth = false;
        let mut retried_org = false;
        loop {
            let response = api_get(
                auth.base,
                "/api/billing/limits",
                &auth.token,
                auth.org_id.as_deref(),
            )
            .send()
            .await
            .map_err(|error| request_error(&error))?;
            let (status, body) = read_body(response).await?;

            if status.is_success() {
                let value: Value = match serde_json::from_str(&body) {
                    Ok(value) => value,
                    Err(_) => {
                        return Ok(SubscriptionQuota::error(
                            QUOTA_TOOL,
                            CredentialStatus::Valid,
                            "Factory returned unrecognized quota data".to_string(),
                        ))
                    }
                };
                let now = chrono::Utc::now().timestamp_millis();
                return Ok(quota::parse_limits(&value, now).unwrap_or_else(|message| {
                    SubscriptionQuota::error(QUOTA_TOOL, CredentialStatus::Valid, message)
                }));
            }

            if status == reqwest::StatusCode::UNAUTHORIZED {
                if auth.kind == FactoryAccountKind::Oauth && !retried_auth {
                    retried_auth = true;
                    auth = match self.auth_for(&id, true).await {
                        Ok(auth) => auth,
                        Err(AuthError::NotFound) => {
                            return Ok(SubscriptionQuota::not_found(QUOTA_TOOL))
                        }
                        Err(AuthError::Reauth) => return Ok(reauth_quota()),
                        Err(AuthError::Transient(message)) => return Err(message),
                    };
                    continue;
                }
                return Ok(match auth.kind {
                    FactoryAccountKind::Oauth => reauth_quota(),
                    FactoryAccountKind::ApiKey => SubscriptionQuota::error(
                        QUOTA_TOOL,
                        CredentialStatus::Expired,
                        "Factory rejected this API key".to_string(),
                    ),
                });
            }

            if status == reqwest::StatusCode::FORBIDDEN
                && !retried_org
                && auth.org_id.is_some()
                && body
                    .to_ascii_lowercase()
                    .contains("active organization is not accessible")
            {
                retried_org = true;
                auth.org_id = self.reset_active_org(&id, &auth).await;
                continue;
            }

            return Ok(SubscriptionQuota::error(
                QUOTA_TOOL,
                CredentialStatus::Valid,
                http_failure("Factory quota query failed", status, &body),
            ));
        }
    }

    fn persist(&self, store: &StoreFile) -> Result<(), String> {
        let mut value = serde_json::to_value(store).map_err(|e| e.to_string())?;
        if let Some(object) = value.as_object_mut() {
            object.insert("version".to_string(), Value::from(STORE_VERSION));
        }
        let content = serde_json::to_vec_pretty(&value).map_err(|e| e.to_string())?;
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        crate::config::atomic_write_private(&self.path, &content).map_err(|e| e.to_string())
    }
}

fn reauth_quota() -> SubscriptionQuota {
    SubscriptionQuota::error(
        QUOTA_TOOL,
        CredentialStatus::Expired,
        "Factory sign-in has expired. Sign in again in Accounts.".to_string(),
    )
}

fn sorted_accounts(store: &StoreFile) -> Vec<FactoryAccount> {
    let mut accounts: Vec<FactoryAccount> = store
        .accounts
        .iter()
        .map(|(id, data)| FactoryAccount::from_data(id, data))
        .collect();
    accounts.sort_by(|a, b| {
        a.authenticated_at
            .cmp(&b.authenticated_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    accounts
}

fn effective_default(store: &StoreFile) -> Option<String> {
    if let Some(id) = store.default_account_id.as_deref() {
        if store.accounts.contains_key(id) {
            return Some(id.to_string());
        }
    }
    sorted_accounts(store)
        .into_iter()
        .next()
        .map(|account| account.id)
}

// ---------- HTTP ----------

fn api_base(region: Option<&str>) -> &'static str {
    if region.is_some_and(|region| region.trim().eq_ignore_ascii_case("eu")) {
        API_BASE_EU
    } else {
        API_BASE_US
    }
}

/// Factory API 的公共请求头（和 Droid CLI 一致）
fn api_get(base: &str, path: &str, token: &str, org_id: Option<&str>) -> reqwest::RequestBuilder {
    let mut request = crate::proxy::http_client::get()
        .get(format!("{base}{path}"))
        .timeout(REQUEST_TIMEOUT)
        .bearer_auth(token)
        .header("X-Factory-Client", "cli")
        .header("X-Client-Version", CLI_VERSION)
        .header(
            reqwest::header::USER_AGENT,
            format!("factory-cli/{CLI_VERSION}"),
        )
        .header(reqwest::header::ACCEPT, "application/json");
    if let Some(org_id) = org_id.filter(|org| !org.is_empty()) {
        request = request.header("X-Factory-Org-Id", org_id);
    }
    request
}

fn request_error(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "Factory request timed out".to_string()
    } else {
        format!("Could not reach Factory: {error}")
    }
}

async fn read_body(response: reqwest::Response) -> Result<(reqwest::StatusCode, String), String> {
    let status = response.status();
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("Could not read Factory's response: {error}"))?;
    if bytes.len() > MAX_BODY {
        return Err("Factory's response is too large".to_string());
    }
    Ok((status, String::from_utf8_lossy(&bytes).into_owned()))
}

/// WorkOS 的接口：一律 POST 表单。400 带 OAuth `error` 字段是正常的回答，不当传输错误。
async fn workos_post(
    path: &str,
    form: &[(&str, &str)],
) -> Result<(reqwest::StatusCode, Value), String> {
    let response = crate::proxy::http_client::get()
        .post(format!("{WORKOS_BASE}{path}"))
        .timeout(REQUEST_TIMEOUT)
        .header(reqwest::header::ACCEPT, "application/json")
        .form(form)
        .send()
        .await
        .map_err(|error| request_error(&error))?;
    let (status, body) = read_body(response).await?;
    Ok((status, serde_json::from_str(&body).unwrap_or(Value::Null)))
}

fn oauth_failure(prefix: &str, status: reqwest::StatusCode, value: &Value) -> String {
    match text_at(value, &["error_description", "message", "error"]) {
        Some(detail) => format!("{prefix}: {detail}"),
        None => format!("{prefix} (HTTP {})", status.as_u16()),
    }
}

fn http_failure(prefix: &str, status: reqwest::StatusCode, body: &str) -> String {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|value| text_at(&value, &["message", "error", "detail"]));
    match detail {
        Some(detail) => format!("{prefix}: HTTP {} {detail}", status.as_u16()),
        None => format!("{prefix}: HTTP {}", status.as_u16()),
    }
}

pub(crate) fn text_at(value: &Value, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| {
        value
            .get(*key)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
    })
}

/// WorkOS 换来的一组令牌
struct TokenSet {
    access_token: String,
    refresh_token: Option<String>,
    organization_id: Option<String>,
    email: Option<String>,
    user_id: Option<String>,
}

impl TokenSet {
    fn from_value(value: &Value) -> Option<Self> {
        let access_token = text_at(value, &["access_token"])?;
        let user = value.get("user").cloned().unwrap_or(Value::Null);
        Some(Self {
            access_token,
            refresh_token: text_at(value, &["refresh_token"]),
            organization_id: text_at(value, &["organization_id"]),
            email: text_at(&user, &["email"]),
            user_id: text_at(&user, &["id"]),
        })
    }
}

enum RefreshError {
    /// 4xx（429 除外）：refresh token 不能再用
    Rejected(String),
    /// 网络、5xx、429：旧令牌留着
    Transient(String),
}

impl RefreshError {
    fn message(&self) -> &str {
        match self {
            Self::Rejected(message) | Self::Transient(message) => message,
        }
    }
}

async fn refresh_tokens(
    refresh_token: &str,
    organization_id: Option<&str>,
) -> Result<TokenSet, RefreshError> {
    let mut form = vec![
        ("grant_type", "refresh_token"),
        ("refresh_token", refresh_token),
        ("client_id", WORKOS_CLIENT_ID),
    ];
    if let Some(organization_id) = organization_id {
        form.push(("organization_id", organization_id));
    }
    let (status, value) = workos_post("/authenticate", &form)
        .await
        .map_err(RefreshError::Transient)?;
    if status.is_success() {
        return TokenSet::from_value(&value)
            .ok_or_else(|| RefreshError::Transient("WorkOS returned no access token".to_string()));
    }
    let message = oauth_failure("Factory token refresh failed", status, &value);
    if status.is_client_error() && status != reqwest::StatusCode::TOO_MANY_REQUESTS {
        Err(RefreshError::Rejected(message))
    } else {
        Err(RefreshError::Transient(message))
    }
}

#[derive(Debug, Default, Clone, PartialEq)]
pub(crate) struct WhoAmI {
    pub user_id: Option<String>,
    /// Factory 组织 ID（activeOrganizationId）
    pub org_id: Option<String>,
    pub email: Option<String>,
    pub region: Option<String>,
}

pub(crate) fn parse_whoami(value: &Value) -> WhoAmI {
    let user = value.get("user").cloned().unwrap_or(Value::Null);
    WhoAmI {
        user_id: text_at(value, &["userId", "user_id"]).or_else(|| text_at(&user, &["id"])),
        org_id: text_at(value, &["orgId", "org_id", "activeOrganizationId"]),
        email: text_at(value, &["email"]).or_else(|| text_at(&user, &["email"])),
        region: text_at(value, &["region"]),
    }
}

async fn whoami_once(
    token: &str,
    org_id: Option<&str>,
    base: &str,
) -> Result<(reqwest::StatusCode, String), String> {
    let response = api_get(base, "/api/cli/whoami", token, org_id)
        .header("X-Factory-Whoami-Extended", "true")
        .send()
        .await
        .map_err(|error| request_error(&error))?;
    read_body(response).await
}

async fn whoami(token: &str, org_id: Option<&str>, base: &str) -> Result<WhoAmI, String> {
    let (mut status, mut body) = whoami_once(token, org_id, base).await?;
    if status == reqwest::StatusCode::FORBIDDEN && org_id.is_some() {
        (status, body) = whoami_once(token, None, base).await?;
    }
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Err("Factory rejected these credentials (HTTP 401)".to_string());
    }
    if !status.is_success() {
        return Err(http_failure("Factory whoami failed", status, &body));
    }
    let value: Value = serde_json::from_str(&body)
        .map_err(|_| "Factory whoami returned unrecognized data".to_string())?;
    Ok(parse_whoami(&value))
}

/// 这个人在 Factory 里属于哪些 WorkOS 组织（令牌还不在组织里时用）
async fn fetch_workos_org_ids(token: &str) -> Result<Vec<String>, String> {
    let response = api_get(API_BASE_US, "/api/cli/org", token, None)
        .send()
        .await
        .map_err(|error| request_error(&error))?;
    let (status, body) = read_body(response).await?;
    if !status.is_success() {
        return Err(http_failure("Factory org lookup failed", status, &body));
    }
    let value: Value = serde_json::from_str(&body)
        .map_err(|_| "Factory org lookup returned unrecognized data".to_string())?;
    Ok(value
        .get("workosOrgIds")
        .and_then(Value::as_array)
        .map(|ids| {
            ids.iter()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default())
}

// ---------- 纯函数（有单元测试） ----------

/// JWT 中间那段（base64url）解出来的 claims；不校验签名，只读字段
pub(crate) fn jwt_claims(token: &str) -> Option<Value> {
    let payload = token.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// JWT 的 `exp`（秒）→ 毫秒
pub(crate) fn jwt_exp_ms(token: &str) -> Option<i64> {
    let exp = jwt_claims(token)?.get("exp")?.as_f64()?;
    (exp.is_finite() && exp > 0.0).then_some((exp * 1000.0) as i64)
}

fn jwt_claim_text(token: &str, claim: &str) -> Option<String> {
    text_at(&jwt_claims(token)?, &[claim])
}

fn factory_key_regex() -> &'static regex::Regex {
    static RE: OnceLock<regex::Regex> = OnceLock::new();
    RE.get_or_init(|| {
        regex::Regex::new(r"\bfk-[A-Za-z0-9_\-]{8,}").expect("valid Factory API key pattern")
    })
}

/// 从一段文本里找出 Factory API Key（`fk-` 开头，至少 8 个字符）
pub(crate) fn find_factory_api_key(text: &str) -> Option<String> {
    factory_key_regex()
        .find(text)
        .map(|found| found.as_str().to_string())
}

/// 账号 ID 用的指纹：不把 Key 本身放进 ID
fn key_fingerprint(key: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(key.as_bytes())
        .iter()
        .take(8)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}
