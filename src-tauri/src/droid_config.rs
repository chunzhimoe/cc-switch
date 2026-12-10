//! Factory Droid 配置（`~/.factory`）
//!
//! - 供应商：`settings.json` 的 `customModels` 数组，一个 CC Switch 供应商对应一个条目。
//!   供应商 ID 是条目在 Droid 里的模型 ID 去掉 `custom:` 前缀。
//! - MCP：`mcp.json` 的 `mcpServers`，标准 stdio/http/sse 格式，启用状态是条目里的 `disabled`。
//!
//! 两个文件都按 JSONC 读写并保留注释和排版（Droid 自己接受带注释的 settings.json）。
//!
//! 没写 `id` 的条目，Droid 按 `custom:<名字>-<同名序号>` 推导：名字是 `displayName`
//! 去掉首尾空白、中间连续空白换成 `-`（没有 `displayName` 字段时用 `model`），序号按同名
//! 条目出现的先后从 0 数。写 `id` 但不以 `custom:` 开头时 Droid 忽略它，按 `custom:<model>`。
//! 序号随增删变化，所以每次写入前把没写 `id` 的条目固定成它当前的推导值。
use crate::config::{atomic_write_private, get_home_dir};
use crate::error::AppError;
use crate::jsonc_document::JsoncDocument;
use indexmap::IndexMap;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const ID_PREFIX: &str = "custom:";

fn droid_config_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

/// Droid 配置根目录：设置里的目录覆盖，否则 `~/.factory`
pub fn get_droid_dir() -> PathBuf {
    crate::settings::get_override_dir(&crate::app_config::AppType::Droid)
        .unwrap_or_else(|| get_home_dir().join(".factory"))
}

pub fn get_droid_settings_path() -> PathBuf {
    get_droid_dir().join("settings.json")
}

pub fn get_droid_mcp_path() -> PathBuf {
    get_droid_dir().join("mcp.json")
}

fn read_contents(path: &Path) -> Result<Option<Vec<u8>>, AppError> {
    match std::fs::read(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(AppError::io(path, err)),
    }
}

struct DroidDocument {
    path: PathBuf,
    previous_contents: Option<Vec<u8>>,
    document: JsoncDocument,
}

impl DroidDocument {
    fn load(path: &Path) -> Result<Self, AppError> {
        let previous_contents = read_contents(path)?;
        let source = match &previous_contents {
            Some(contents) => std::str::from_utf8(contents).map_err(|e| {
                AppError::Config(format!(
                    "Invalid UTF-8 in Droid config {}: {e}",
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
            AppError::Config(format!("Invalid Droid config {}: {e}", path.display()))
        })?;
        Ok(Self {
            path: path.to_path_buf(),
            previous_contents,
            document,
        })
    }

    // 调用方从读到写一直持有 droid_config_lock。
    fn save(self) -> Result<(), AppError> {
        let source = self.document.validated_source()?;
        if read_contents(&self.path)? != self.previous_contents {
            return Err(AppError::Conflict(format!(
                "Droid config changed on disk. Please reload and try again: {}",
                self.path.display()
            )));
        }
        if self.previous_contents.as_deref() != Some(source.as_bytes()) {
            if let Some(parent) = self.path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| AppError::io(parent, e))?;
            }
            // settings.json 里有 API Key，mcp.json 可能有请求头凭据：按私有权限写。
            atomic_write_private(&self.path, source.as_bytes())?;
        }
        Ok(())
    }
}

fn read_config(path: &Path) -> Result<Value, AppError> {
    let _guard = crate::sync_utils::lock_file_operation(droid_config_lock());
    Ok(DroidDocument::load(path)?.document.value().clone())
}

fn edit_config(
    path: &Path,
    edit: impl FnOnce(&mut Map<String, Value>) -> Result<(), AppError>,
) -> Result<(), AppError> {
    let _guard = crate::sync_utils::lock_file_operation(droid_config_lock());
    let mut document = DroidDocument::load(path)?;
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
// customModels
// ============================================================================

fn derived_base(entry: &Value) -> String {
    let name = match entry.get("displayName") {
        Some(Value::String(name)) => name.as_str(),
        _ => entry
            .get("model")
            .and_then(Value::as_str)
            .unwrap_or_default(),
    };
    name.split_whitespace().collect::<Vec<_>>().join("-")
}

/// 每个条目在 Droid 里的模型 ID（含 `custom:` 前缀），与 `customModels` 一一对应。
fn model_ids(models: &[Value]) -> Vec<String> {
    let mut counters: HashMap<String, usize> = HashMap::new();
    models
        .iter()
        .map(|entry| match entry.get("id").and_then(Value::as_str) {
            Some(id) if id.starts_with(ID_PREFIX) => id.to_string(),
            Some(_) => format!(
                "{ID_PREFIX}{}",
                entry
                    .get("model")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
            ),
            None => {
                let base = derived_base(entry);
                let counter = counters.entry(base.clone()).or_default();
                let id = format!("{ID_PREFIX}{base}-{counter}");
                *counter += 1;
                id
            }
        })
        .collect()
}

fn custom_models(config: &Value) -> &[Value] {
    config
        .get("customModels")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
}

/// Droid 里的自定义模型，键是去掉 `custom:` 的模型 ID。同 ID 的条目 Droid 只用前一个，这里也一样。
pub fn get_providers() -> Result<IndexMap<String, Value>, AppError> {
    let config = read_config(&get_droid_settings_path())?;
    let models = custom_models(&config);
    let mut providers = IndexMap::new();
    for (entry, id) in models.iter().zip(model_ids(models)) {
        if !entry.is_object() {
            continue;
        }
        let key = id.trim_start_matches(ID_PREFIX).to_string();
        if key.is_empty() || providers.contains_key(&key) {
            log::warn!("Skip Droid custom model with duplicate or empty id: {id}");
            continue;
        }
        providers.insert(key, entry.clone());
    }
    Ok(providers)
}

pub fn provider_key_exists(id: &str) -> Result<bool, AppError> {
    Ok(get_providers()?.contains_key(id))
}

pub(crate) fn validate_provider(id: &str, config: &Value) -> Result<(), AppError> {
    if id.trim().is_empty() || id.chars().any(char::is_whitespace) {
        return Err(AppError::InvalidInput(
            "Droid model id must not be empty or contain whitespace".into(),
        ));
    }
    let Some(object) = config.as_object() else {
        return Err(AppError::InvalidInput(
            "Droid configuration must be a JSON object".into(),
        ));
    };
    let non_empty = |field: &str| {
        object
            .get(field)
            .and_then(Value::as_str)
            .is_some_and(|value| !value.trim().is_empty())
    };
    if !non_empty("model") {
        return Err(AppError::InvalidInput("Enter a Droid model name".into()));
    }
    if !non_empty("provider") {
        return Err(AppError::InvalidInput(
            "Select a Droid provider type".into(),
        ));
    }
    if !object.contains_key("bedrock") {
        let base_url = object
            .get("baseUrl")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if !url::Url::parse(base_url)
            .is_ok_and(|url| matches!(url.scheme(), "http" | "https") && url.host_str().is_some())
        {
            return Err(AppError::InvalidInput(
                "Enter a valid Droid base URL".into(),
            ));
        }
    }
    // Droid 拒绝空的 apiKey；不需要密钥时整个字段不写。
    if object
        .get("apiKey")
        .is_some_and(|key| key.as_str().is_none_or(|key| key.trim().is_empty()))
    {
        return Err(AppError::InvalidInput(
            "Droid apiKey must not be empty; remove it for keyless endpoints".into(),
        ));
    }
    Ok(())
}

/// 把没写 `id` 的条目固定成当前推导出的 ID，返回各条目的 ID。
fn pin_model_ids(models: &mut [Value]) -> Vec<String> {
    let ids = model_ids(models);
    for (entry, id) in models.iter_mut().zip(&ids) {
        if let Some(object) = entry.as_object_mut() {
            let explicit = object
                .get("id")
                .and_then(Value::as_str)
                .is_some_and(|id| id.starts_with(ID_PREFIX));
            if !explicit {
                object.insert("id".into(), json!(id));
            }
        }
    }
    ids
}

fn models_mut(config: &mut Map<String, Value>) -> Result<&mut Vec<Value>, AppError> {
    let models = config.entry("customModels").or_insert_with(|| json!([]));
    if models.is_null() {
        *models = json!([]);
    }
    models
        .as_array_mut()
        .ok_or_else(|| AppError::Config("Droid settings.json customModels must be an array".into()))
}

/// 写入或更新一个自定义模型。`name` 是 CC Switch 里的供应商名，作为 `displayName`。
pub fn set_provider(id: &str, name: &str, config: &Value) -> Result<(), AppError> {
    validate_provider(id, config)?;
    let model_id = format!("{ID_PREFIX}{id}");
    let mut entry = config.clone();
    let object = entry.as_object_mut().expect("validated object");
    object.insert("id".into(), json!(model_id));
    if !name.trim().is_empty() {
        object.insert("displayName".into(), json!(name.trim()));
    }
    edit_config(&get_droid_settings_path(), |settings| {
        let models = models_mut(settings)?;
        let ids = pin_model_ids(models);
        match ids.iter().position(|existing| *existing == model_id) {
            Some(index) => models[index] = entry,
            None => models.push(entry),
        }
        Ok(())
    })
}

pub fn remove_provider(id: &str) -> Result<(), AppError> {
    let path = get_droid_settings_path();
    if !path.exists() {
        return Ok(());
    }
    let model_id = format!("{ID_PREFIX}{id}");
    edit_config(&path, |settings| {
        let Some(Value::Array(models)) = settings.get_mut("customModels") else {
            return Ok(());
        };
        if !model_ids(models).contains(&model_id) {
            return Ok(());
        }
        let ids = pin_model_ids(models);
        let mut ids = ids.into_iter();
        models.retain(|_| ids.next().as_deref() != Some(model_id.as_str()));
        Ok(())
    })
}

/// 供应商的 base URL（测速、流式检查用）
pub(crate) fn provider_base_url(config: &Value) -> Result<String, AppError> {
    config
        .get("baseUrl")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .map(|url| url.trim_end_matches('/').to_string())
        .ok_or_else(|| AppError::Message("Droid provider is missing baseUrl".into()))
}

// ============================================================================
// mcp.json
// ============================================================================

pub fn get_mcp_servers() -> Result<Map<String, Value>, AppError> {
    let config = read_config(&get_droid_mcp_path())?;
    Ok(config
        .get("mcpServers")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default())
}

pub fn set_mcp_server(id: &str, spec: Value) -> Result<(), AppError> {
    edit_config(&get_droid_mcp_path(), |config| {
        let servers = config.entry("mcpServers").or_insert_with(|| json!({}));
        if !servers.is_object() {
            log::warn!("Droid mcp.json mcpServers is not an object; resetting it");
            *servers = json!({});
        }
        servers
            .as_object_mut()
            .expect("checked above")
            .insert(id.to_string(), spec);
        Ok(())
    })
}

pub fn remove_mcp_server(id: &str) -> Result<(), AppError> {
    let path = get_droid_mcp_path();
    if !path.exists() {
        return Ok(());
    }
    edit_config(&path, |config| {
        if let Some(servers) = config.get_mut("mcpServers").and_then(Value::as_object_mut) {
            servers.remove(id);
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_ids_follow_droid_derivation() {
        // 与 Droid 1.30.0 `droid exec -m <无效>` 列出的自定义模型 ID 一致
        let models = vec![
            json!({"model": "m-a", "displayName": "Dup Name"}),
            json!({"model": "m-b", "displayName": "Dup Name"}),
            json!({"model": "m-c", "displayName": " lead tab\tx "}),
            json!({"model": "m c"}),
            json!({"model": "m-d", "displayName": ""}),
            json!({"model": "m-e", "id": "no-prefix"}),
            json!({"model": "m-f", "id": "custom:Dup-Name-0"}),
        ];
        assert_eq!(
            model_ids(&models),
            vec![
                "custom:Dup-Name-0",
                "custom:Dup-Name-1",
                "custom:lead-tab-x-0",
                "custom:m-c-0",
                "custom:-0",
                "custom:m-e",
                "custom:Dup-Name-0",
            ]
        );
    }

    #[test]
    fn pinning_keeps_ids_stable_when_an_earlier_twin_is_removed() {
        let mut models = vec![
            json!({"model": "a", "displayName": "Same"}),
            json!({"model": "b", "displayName": "Same"}),
        ];
        pin_model_ids(&mut models);
        models.remove(0);
        assert_eq!(model_ids(&models), vec!["custom:Same-1"]);
    }

    use crate::test_support::EnvVars;

    /// Restores the previous settings before the previous home comes back.
    struct TestHomeGuard {
        settings: crate::settings::AppSettings,
        _env: EnvVars,
    }
    impl TestHomeGuard {
        fn set(home: &Path) -> Self {
            let env = EnvVars::new().set("CC_SWITCH_TEST_HOME", home);
            let guard = Self {
                settings: crate::settings::get_settings(),
                _env: env,
            };
            crate::settings::update_settings(Default::default()).unwrap();
            guard
        }
    }
    impl Drop for TestHomeGuard {
        fn drop(&mut self) {
            crate::settings::update_settings(self.settings.clone()).unwrap();
        }
    }

    #[test]
    #[serial_test::serial]
    fn set_and_remove_keep_comments_and_user_models() {
        let temp = tempfile::tempdir().unwrap();
        let _guard = TestHomeGuard::set(temp.path());
        let dir = temp.path().join(".factory");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("settings.json"),
            "{\n  // keep me\n  \"theme\": \"dark\",\n  \"customModels\": [\n    {\"model\": \"a\", \"displayName\": \"Twin\", \"baseUrl\": \"https://a.test\", \"provider\": \"openai\"},\n    {\"model\": \"b\", \"displayName\": \"Twin\", \"baseUrl\": \"https://b.test\", \"provider\": \"openai\"}\n  ]\n}\n",
        )
        .unwrap();
        assert_eq!(
            get_providers().unwrap().keys().collect::<Vec<_>>(),
            vec!["Twin-0", "Twin-1"]
        );

        let config = json!({"model": "m", "provider": "anthropic", "baseUrl": "https://relay.test", "apiKey": "k"});
        set_provider("relay", "Relay", &config).unwrap();
        // Removing the first twin must not rename the second one.
        remove_provider("Twin-0").unwrap();

        let text = std::fs::read_to_string(dir.join("settings.json")).unwrap();
        assert!(text.contains("// keep me"), "{text}");
        let providers = get_providers().unwrap();
        assert_eq!(
            providers.keys().collect::<Vec<_>>(),
            vec!["Twin-1", "relay"]
        );
        assert_eq!(providers["relay"]["displayName"], "Relay");
        assert_eq!(providers["relay"]["id"], "custom:relay");
        assert_eq!(
            read_config(&get_droid_settings_path()).unwrap()["theme"],
            "dark"
        );

        set_mcp_server(
            "srv",
            json!({"type": "stdio", "command": "npx", "disabled": false}),
        )
        .unwrap();
        assert!(get_mcp_servers().unwrap().contains_key("srv"));
        remove_mcp_server("srv").unwrap();
        assert!(get_mcp_servers().unwrap().is_empty());
    }

    #[test]
    fn validation_rejects_empty_api_key_but_allows_keyless() {
        let base = json!({"model": "m", "provider": "openai", "baseUrl": "https://x.test/v1"});
        assert!(validate_provider("p", &base).is_ok());
        let mut empty_key = base.clone();
        empty_key["apiKey"] = json!("");
        assert!(validate_provider("p", &empty_key).is_err());
        assert!(validate_provider("has space", &base).is_err());
        let bedrock = json!({"model": "m", "provider": "anthropic", "bedrock": {}});
        assert!(validate_provider("p", &bedrock).is_ok());
    }
}
