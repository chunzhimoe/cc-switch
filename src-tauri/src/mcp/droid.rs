//! Factory Droid MCP 同步和导入模块
//!
//! Droid 的 `~/.factory/mcp.json` 用标准 stdio/http/sse 格式（与 Claude Code 一致），
//! 只是把启用状态写成条目里的 `disabled`。CC Switch 用 `apps.droid` 表示启用，边界处
//! 统一这一个字段：写出时 `disabled: false`，导入时去掉它并映射到 `apps.droid`。

use serde_json::Value;
use std::collections::HashMap;

use crate::app_config::{McpApps, McpServer, MultiAppConfig};
use crate::droid_config;
use crate::error::AppError;

use super::validation::validate_server_spec;

/// Droid 没装（没有 `~/.factory`）时不写
fn should_sync_droid_mcp() -> bool {
    droid_config::get_droid_dir().exists()
}

fn spec_for_droid(server_spec: &Value) -> Result<Value, AppError> {
    let mut spec = server_spec.clone();
    let object = spec
        .as_object_mut()
        .ok_or_else(|| AppError::McpValidation("MCP 服务器连接定义必须为 JSON 对象".into()))?;
    object.remove("enabled");
    object.insert("disabled".to_string(), Value::Bool(false));
    Ok(spec)
}

fn spec_from_droid(mut spec: Value) -> (Value, bool) {
    let disabled = spec
        .as_object_mut()
        .and_then(|object| object.remove("disabled"))
        .and_then(|value| value.as_bool())
        .unwrap_or(false);
    (spec, !disabled)
}

pub fn sync_single_server_to_droid(id: &str, server_spec: &Value) -> Result<(), AppError> {
    if !should_sync_droid_mcp() {
        return Ok(());
    }
    droid_config::set_mcp_server(id, spec_for_droid(server_spec)?)
}

pub fn remove_server_from_droid(id: &str) -> Result<(), AppError> {
    if !should_sync_droid_mcp() {
        return Ok(());
    }
    droid_config::remove_mcp_server(id)
}

/// 从 Droid 的 mcp.json 导入。已有的服务器只更新 `apps.droid`，不覆盖其他字段。
pub fn import_from_droid(config: &mut MultiAppConfig) -> Result<usize, AppError> {
    let mcp_map = droid_config::get_mcp_servers()?;
    if mcp_map.is_empty() {
        return Ok(0);
    }
    let servers = config.mcp.servers.get_or_insert_with(HashMap::new);
    let mut changed = 0;
    for (id, spec) in mcp_map {
        let (spec, enabled) = spec_from_droid(spec);
        if let Err(e) = validate_server_spec(&spec) {
            log::warn!("Skip invalid Droid MCP server '{id}': {e}");
            continue;
        }
        if let Some(existing) = servers.get_mut(&id) {
            if existing.apps.droid != enabled {
                existing.apps.droid = enabled;
                changed += 1;
            }
            continue;
        }
        servers.insert(
            id.clone(),
            McpServer {
                id: id.clone(),
                name: id.clone(),
                server: spec,
                apps: McpApps {
                    droid: enabled,
                    ..Default::default()
                },
                description: None,
                homepage: None,
                docs: None,
                tags: Vec::new(),
            },
        );
        changed += 1;
        log::info!("Imported new MCP server '{id}' from Droid");
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn disabled_flag_maps_to_app_state_both_ways() {
        let spec =
            json!({"type": "stdio", "command": "npx", "args": ["-y", "x"], "enabled": false});
        let written = spec_for_droid(&spec).unwrap();
        assert_eq!(written["disabled"], false);
        assert!(written.get("enabled").is_none());

        let (imported, enabled) =
            spec_from_droid(json!({"type": "http", "url": "https://x.test/mcp", "disabled": true}));
        assert!(!enabled);
        assert!(imported.get("disabled").is_none());
        validate_server_spec(&imported).expect("http spec is valid");
    }
}
