//! Amp 配置（`~/.config/amp`）
//!
//! - MCP：用户设置 `settings.json`（或已有的 `settings.jsonc`）里的 `amp.mcpServers`。
//!   Amp 文档里的条目字段是 `command/args/env`（stdio）和 `url/headers`（http），另有
//!   `includeTools` 等；启用状态与 Droid 一样写成条目里的 `disabled`，Amp 会忽略这个
//!   多余字段。
//! - 提示词：`AGENTS.md`（个人全局提示词，Amp 总会带上）。
//! - 技能：`skills/` 目录，每个技能一个子目录，里面有 `SKILL.md`。
//!
//! 设置文件按 JSONC 读写并保留注释和排版（Amp 接受带注释的 settings.json）。
//! 账号与额度数据在 `~/.local/share/amp`（[`get_amp_data_dir`]），由 amp_account 模块处理。
use crate::config::{atomic_write_private, get_home_dir};
use crate::error::AppError;
use crate::jsonc_document::JsoncDocument;
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

fn amp_config_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

/// Amp 配置根目录：设置里的目录覆盖，否则 `~/.config/amp`
pub fn get_amp_dir() -> PathBuf {
    crate::settings::get_override_dir(&crate::app_config::AppType::Amp)
        .unwrap_or_else(|| get_home_dir().join(".config").join("amp"))
}

/// Amp 账号/线程数据目录：`$XDG_DATA_HOME/amp`（默认 `~/.local/share/amp`）。
/// 不受配置目录覆盖影响：CLI 的登录态只认这里。
pub fn get_amp_data_dir() -> PathBuf {
    std::env::var_os("XDG_DATA_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| get_home_dir().join(".local").join("share"))
        .join("amp")
}

/// 用户设置文件：优先沿用已存在的 `settings.jsonc`，否则用 `settings.json`。
pub fn get_amp_settings_path() -> PathBuf {
    let dir = get_amp_dir();
    let jsonc = dir.join("settings.jsonc");
    if jsonc.exists() && !dir.join("settings.json").exists() {
        jsonc
    } else {
        dir.join("settings.json")
    }
}

pub fn get_amp_agents_md_path() -> PathBuf {
    get_amp_dir().join("AGENTS.md")
}

pub fn get_amp_skills_dir() -> PathBuf {
    get_amp_dir().join("skills")
}

fn read_contents(path: &Path) -> Result<Option<Vec<u8>>, AppError> {
    match std::fs::read(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(AppError::io(path, err)),
    }
}

struct AmpDocument {
    path: PathBuf,
    previous_contents: Option<Vec<u8>>,
    document: JsoncDocument,
}

impl AmpDocument {
    fn load(path: &Path) -> Result<Self, AppError> {
        let previous_contents = read_contents(path)?;
        let source = match &previous_contents {
            Some(contents) => std::str::from_utf8(contents).map_err(|e| {
                AppError::Config(format!(
                    "Invalid UTF-8 in Amp config {}: {e}",
                    path.display()
                ))
            })?,
            None => "{}\n",
        };
        let source = if source.trim().is_empty() {
            "{}\n"
        } else {
            source
        };
        let document = JsoncDocument::parse(source).map_err(|e| {
            AppError::Config(format!("Invalid Amp config {}: {e}", path.display()))
        })?;
        Ok(Self {
            path: path.to_path_buf(),
            previous_contents,
            document,
        })
    }

    // 调用方从读到写一直持有 amp_config_lock。
    fn save(self) -> Result<(), AppError> {
        let source = self.document.validated_source()?;
        if read_contents(&self.path)? != self.previous_contents {
            return Err(AppError::Conflict(format!(
                "Amp config changed on disk. Please reload and try again: {}",
                self.path.display()
            )));
        }
        if self.previous_contents.as_deref() != Some(source.as_bytes()) {
            if let Some(parent) = self.path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| AppError::io(parent, e))?;
            }
            // settings.json 可能带有请求头凭据：按私有权限写。
            atomic_write_private(&self.path, source.as_bytes())?;
        }
        Ok(())
    }
}

fn edit_settings(
    edit: impl FnOnce(&mut Map<String, Value>) -> Result<(), AppError>,
) -> Result<(), AppError> {
    let _guard = crate::sync_utils::lock_file_operation(amp_config_lock());
    let path = get_amp_settings_path();
    let mut document = AmpDocument::load(&path)?;
    let mut desired = document.document.value().clone();
    edit(
        desired
            .as_object_mut()
            .expect("JsoncDocument::parse only accepts object roots"),
    )?;
    if document.document.apply(&desired)? {
        document.save()?;
    }
    Ok(())
}

// ============================================================================
// amp.mcpServers
// ============================================================================

fn mcp_servers_mut(settings: &mut Map<String, Value>) -> &mut Map<String, Value> {
    settings
        .entry("amp.mcpServers")
        .or_insert_with(|| Value::Object(Map::new()));
    if !settings["amp.mcpServers"].is_object() {
        log::warn!("Amp settings amp.mcpServers is not an object; resetting it");
        settings.insert("amp.mcpServers".to_string(), Value::Object(Map::new()));
    }
    settings["amp.mcpServers"]
        .as_object_mut()
        .expect("checked object above")
}

/// Amp 里的 MCP 服务器（`amp.mcpServers` 的原样条目）。
pub fn get_mcp_servers() -> Result<Map<String, Value>, AppError> {
    let _guard = crate::sync_utils::lock_file_operation(amp_config_lock());
    let path = get_amp_settings_path();
    let document = AmpDocument::load(&path)?;
    Ok(document
        .document
        .value()
        .get("amp.mcpServers")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default())
}

pub fn set_mcp_server(id: &str, spec: Value) -> Result<(), AppError> {
    if id.trim().is_empty() {
        return Err(AppError::InvalidInput(
            "MCP server id must not be empty".into(),
        ));
    }
    if !spec.is_object() {
        return Err(AppError::McpValidation(
            "MCP 服务器连接定义必须为 JSON 对象".into(),
        ));
    }
    edit_settings(|settings| {
        mcp_servers_mut(settings).insert(id.to_string(), spec);
        Ok(())
    })
}

pub fn remove_mcp_server(id: &str) -> Result<(), AppError> {
    edit_settings(|settings| {
        mcp_servers_mut(settings).remove(id);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_servers_mut_creates_and_repairs_the_key() {
        let mut settings = Map::new();
        mcp_servers_mut(&mut settings).insert("a".to_string(), Value::Null);
        assert!(settings["amp.mcpServers"].is_object());

        let mut broken = Map::new();
        broken.insert("amp.mcpServers".to_string(), Value::Bool(true));
        assert!(mcp_servers_mut(&mut broken).is_empty());
    }
}
