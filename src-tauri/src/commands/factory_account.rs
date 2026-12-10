//! Factory（Droid）官方账号的专用命令。设备码登录、状态、切换、删除走授权中心的通用
//! `auth_*` 命令（provider id `factory_oauth`），这里只放 Factory 特有的：添加 API Key
//! 和查官方额度。

use std::sync::Arc;

use crate::commands::auth::{map_factory_account, ManagedAuthAccount};
use crate::services::factory_account::FactoryAccountManager;
use crate::services::subscription::SubscriptionQuota;

pub struct FactoryAccountState(pub Arc<FactoryAccountManager>);

/// 添加一个 Factory API Key（`fk-…`，whoami 验证后入库），返回收录好的账号。
#[tauri::command(rename_all = "camelCase")]
pub async fn factory_account_add_api_key(
    api_key: String,
    state: tauri::State<'_, FactoryAccountState>,
) -> Result<ManagedAuthAccount, String> {
    let account = state.0.add_api_key(&api_key).await?;
    let default = state.0.default_account_id().await;
    Ok(map_factory_account(account, default.as_deref()))
}

/// 查 Factory 官方额度；不传 `account_id` 时用默认账号。
#[tauri::command(rename_all = "camelCase")]
pub async fn factory_account_quota(
    account_id: Option<String>,
    state: tauri::State<'_, FactoryAccountState>,
) -> Result<SubscriptionQuota, String> {
    state.0.quota(account_id.as_deref()).await
}
