//! 从 Factory Droid 的会话目录导入用量：`<droid dir>/sessions/<cwd>/<id>.settings.json`。
//!
//! Droid 不在 `<id>.jsonl` 转录里按请求记用量，只在同名 `settings.json` 的 `tokenUsage`
//! 里记整段会话的累计值（`inputTokens` 不含缓存，`outputTokens` 已含思考 token）。
//! 这里按「累计值变化量」入库：游标的 `parser_state` 存上次入库时的累计值，每次只把
//! 增量记成一行；`request_id` 用当时的累计值签名，`session_usage_dedup` 回执保证同一份
//! 累计值不会入库两次。累计值变小（会话被改写）时只重置基线，不倒扣。
//!
//! `inclusiveTokenUsage` 含子代理，子代理自己也有会话文件，所以只用 `tokenUsage`；
//! 子代理会话（`session_start.callingSessionId`）记在调用它的会话名下。
//! 模型取 `settings.json` 的 `model`：`custom:<id>` 换成 `customModels` 里该条目的 `model`。
use crate::database::{lock_conn, Database};
use crate::error::AppError;
use crate::proxy::usage::parser::TokenUsage;
use crate::services::{
    session_usage::{cost_columns, metadata_modified_nanos, SessionSyncResult, SyncCursors},
    sql_helpers::INPUT_TOKEN_SEMANTICS_FRESH,
    usage_stats::find_model_pricing,
};
use indexmap::IndexMap;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
};

const DATA_SOURCE: &str = "droid_session";
const PROVIDER_ID: &str = "_droid_session";
const CURSOR_PREFIX: &str = "droid:v1:";
const SETTINGS_SUFFIX: &str = ".settings.json";

pub(crate) fn sync_droid_usage(
    db: &Database,
    cursors: &SyncCursors,
) -> Result<SessionSyncResult, AppError> {
    let custom_models = crate::droid_config::get_providers().unwrap_or_default();
    sync_sessions(
        db,
        &crate::droid_config::get_droid_dir().join("sessions"),
        &custom_models,
        cursors,
    )
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Totals {
    input: u64,
    output: u64,
    cache_read: u64,
    cache_write: u64,
}

impl Totals {
    fn from_settings(settings: &Value) -> Option<Self> {
        let usage = settings.get("tokenUsage")?;
        let field = |name: &str| usage.get(name).and_then(Value::as_u64).unwrap_or(0);
        Some(Self {
            input: field("inputTokens"),
            output: field("outputTokens"),
            cache_read: field("cacheReadTokens"),
            cache_write: field("cacheCreationTokens"),
        })
    }

    fn is_zero(&self) -> bool {
        *self == Self::default()
    }

    /// 任一字段变小说明会话被改写，返回 None 让调用方只重置基线。
    fn since(&self, previous: &Self) -> Option<Self> {
        Some(Self {
            input: self.input.checked_sub(previous.input)?,
            output: self.output.checked_sub(previous.output)?,
            cache_read: self.cache_read.checked_sub(previous.cache_read)?,
            cache_write: self.cache_write.checked_sub(previous.cache_write)?,
        })
    }

    fn signature(&self) -> String {
        format!(
            "{}-{}-{}-{}",
            self.input, self.output, self.cache_read, self.cache_write
        )
    }
}

fn settings_files(sessions: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let Ok(entries) = fs::read_dir(sessions) else {
        return files;
    };
    let mut push_if_settings = |path: PathBuf| {
        if path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.ends_with(SETTINGS_SUFFIX))
        {
            files.push(path);
        }
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Ok(children) = fs::read_dir(&path) {
                for child in children.flatten() {
                    push_if_settings(child.path());
                }
            }
        } else {
            push_if_settings(path);
        }
    }
    files.sort();
    files
}

fn session_id_of(settings_path: &Path) -> Option<String> {
    let name = settings_path.file_name()?.to_str()?;
    let id = name.strip_suffix(SETTINGS_SUFFIX)?;
    (!id.is_empty()).then(|| id.to_string())
}

/// 子代理会话记在调用方名下：读转录第一行的 `session_start.callingSessionId`。
fn owning_session(settings_path: &Path, session_id: &str) -> String {
    let transcript = settings_path.with_file_name(format!("{session_id}.jsonl"));
    let calling = fs::File::open(transcript).ok().and_then(|file| {
        let mut line = String::new();
        BufReader::new(file).read_line(&mut line).ok()?;
        let record: Value = serde_json::from_str(line.trim()).ok()?;
        if record.get("type").and_then(Value::as_str) != Some("session_start") {
            return None;
        }
        record
            .get("callingSessionId")
            .and_then(Value::as_str)
            .filter(|id| !id.is_empty())
            .map(str::to_string)
    });
    calling.unwrap_or_else(|| session_id.to_string())
}

fn resolve_model(model: Option<&str>, custom_models: &IndexMap<String, Value>) -> String {
    let Some(model) = model.map(str::trim).filter(|model| !model.is_empty()) else {
        return "droid".to_string();
    };
    match model.strip_prefix("custom:") {
        Some(id) => custom_models
            .get(id)
            .and_then(|entry| entry.get("model"))
            .and_then(Value::as_str)
            .filter(|model| !model.trim().is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| id.to_string()),
        None => model.to_string(),
    }
}

fn sync_sessions(
    db: &Database,
    sessions: &Path,
    custom_models: &IndexMap<String, Value>,
    cursors: &SyncCursors,
) -> Result<SessionSyncResult, AppError> {
    let mut result = SessionSyncResult::default();
    for path in settings_files(sessions) {
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        let modified = metadata_modified_nanos(&meta);
        let key = format!("{CURSOR_PREFIX}{}", path.to_string_lossy());
        let cursor = cursors.get(&key);
        if cursor
            .is_some_and(|c| c.last_modified == modified && c.last_line_offset == meta.len() as i64)
        {
            continue;
        }
        let previous = cursor
            .and_then(|c| c.parser_state.as_deref())
            .and_then(|state| serde_json::from_str::<Totals>(state).ok());
        match sync_file(
            db,
            &path,
            &key,
            modified,
            meta.len() as i64,
            previous,
            custom_models,
        ) {
            Ok(part) => result.merge(part),
            Err(error) => result
                .errors
                .push(format!("Droid session {}: {error}", path.display())),
        }
    }
    Ok(result)
}

fn sync_file(
    db: &Database,
    path: &Path,
    key: &str,
    modified: i64,
    size: i64,
    previous: Option<Totals>,
    custom_models: &IndexMap<String, Value>,
) -> Result<SessionSyncResult, AppError> {
    let mut result = SessionSyncResult {
        files_scanned: 1,
        ..Default::default()
    };
    let contents = fs::read(path).map_err(|error| AppError::io(path, error))?;
    // Droid 可能正在写这个文件：解析不了就不推进游标，下一轮再读。
    let Ok(settings) = serde_json::from_slice::<Value>(&contents) else {
        return Ok(result);
    };
    let Some(session_id) = session_id_of(path) else {
        return Ok(result);
    };
    let totals = Totals::from_settings(&settings).unwrap_or_default();
    let delta = match previous {
        Some(previous) => totals.since(&previous),
        None => Some(totals),
    };

    let mut conn = lock_conn!(db.conn);
    let tx = conn.transaction()?;
    if let Some(delta) = delta.filter(|delta| !delta.is_zero()) {
        let request_id = format!("droid:{session_id}:{}", totals.signature());
        if tx.execute(
            "INSERT OR IGNORE INTO session_usage_dedup (data_source, request_id, semantic_id, has_entry_id) VALUES (?1, ?2, ?2, 1)",
            [DATA_SOURCE, &request_id],
        )? == 0
        {
            result.skipped += 1;
        } else {
            let model = resolve_model(settings.get("model").and_then(Value::as_str), custom_models);
            let clamp = |n: u64| n.min(u32::MAX as u64) as u32;
            let usage = TokenUsage {
                input_tokens: clamp(delta.input),
                output_tokens: clamp(delta.output),
                cache_read_tokens: clamp(delta.cache_read),
                cache_creation_tokens: clamp(delta.cache_write),
                cache_creation_1h_tokens: 0,
                model: Some(model.clone()),
                message_id: None,
            };
            let amounts = cost_columns(
                "droid",
                &usage,
                find_model_pricing(&tx, &model).as_ref(),
                Decimal::ONE,
            );
            let owner = owning_session(path, &session_id);
            tx.execute(
                "INSERT OR IGNORE INTO proxy_request_logs (
                    request_id, provider_id, app_type, model, request_model, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
                    input_cost_usd, output_cost_usd, cache_read_cost_usd, cache_creation_cost_usd, total_cost_usd,
                    latency_ms, status_code, session_id, provider_type, is_streaming, cost_multiplier, created_at, data_source, input_token_semantics
                ) VALUES (?1, ?2, 'droid', ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, 200, ?13, ?14, 1, '1', ?15, ?14, ?16)",
                rusqlite::params![
                    request_id,
                    PROVIDER_ID,
                    model,
                    usage.input_tokens,
                    usage.output_tokens,
                    usage.cache_read_tokens,
                    usage.cache_creation_tokens,
                    amounts[0],
                    amounts[1],
                    amounts[2],
                    amounts[3],
                    amounts[4],
                    owner,
                    DATA_SOURCE,
                    modified / 1_000_000_000,
                    INPUT_TOKEN_SEMANTICS_FRESH,
                ],
            )?;
            result.imported += 1;
        }
    }
    let state = serde_json::to_string(&totals)
        .map_err(|error| AppError::Config(format!("serialize Droid usage state: {error}")))?;
    tx.execute(
        "INSERT OR REPLACE INTO session_log_sync (file_path, last_modified, last_line_offset, last_synced_at, parser_state)
         VALUES (?1, ?2, ?3, strftime('%s','now'), ?4)",
        rusqlite::params![key, modified, size, state],
    )?;
    tx.commit()?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::session_usage::load_sync_cursors;

    fn write_settings(path: &Path, model: &str, input: u64, output: u64, read: u64, write: u64) {
        let body = serde_json::json!({
            "model": model,
            "tokenUsage": {
                "inputTokens": input, "outputTokens": output,
                "cacheCreationTokens": write, "cacheReadTokens": read,
                "thinkingTokens": 0, "factoryCredits": 0
            },
            "inclusiveTokenUsage": {"inputTokens": 999999}
        });
        fs::write(path, body.to_string()).unwrap();
        // 同一秒内多次写入时 mtime 可能不变，靠文件长度区分不够稳：手动推进 mtime。
        let file = fs::OpenOptions::new().append(true).open(path).unwrap();
        let bump = std::time::SystemTime::now()
            + std::time::Duration::from_millis(input + output + read + write);
        file.set_modified(bump).unwrap();
    }

    fn sync(db: &Database, root: &Path, models: &IndexMap<String, Value>) -> SessionSyncResult {
        sync_sessions(db, root, models, &load_sync_cursors(db).unwrap()).unwrap()
    }

    fn rows(db: &Database) -> Vec<(String, String, String, i64, i64, i64, i64)> {
        let conn = db.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT request_id, session_id, model, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens FROM proxy_request_logs WHERE app_type = 'droid' ORDER BY rowid")
            .unwrap();
        stmt.query_map([], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
                row.get(5)?,
                row.get(6)?,
            ))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
    }

    #[test]
    fn droid_usage_imports_cumulative_deltas_once() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("-Users-me-proj");
        fs::create_dir_all(&project).unwrap();
        let settings = project.join("s1.settings.json");
        write_settings(&settings, "claude-opus-5-5", 100, 20, 1000, 50);
        let db = Database::memory().unwrap();
        let models = IndexMap::new();

        assert_eq!(sync(&db, dir.path(), &models).imported, 1);
        assert_eq!(sync(&db, dir.path(), &models).imported, 0);

        write_settings(&settings, "claude-opus-5-5", 150, 30, 1500, 50);
        assert_eq!(sync(&db, dir.path(), &models).imported, 1);
        assert_eq!(
            rows(&db),
            vec![
                (
                    "droid:s1:100-20-1000-50".into(),
                    "s1".into(),
                    "claude-opus-5-5".into(),
                    100,
                    20,
                    1000,
                    50
                ),
                (
                    "droid:s1:150-30-1500-50".into(),
                    "s1".into(),
                    "claude-opus-5-5".into(),
                    50,
                    10,
                    500,
                    0
                ),
            ]
        );
    }

    #[test]
    fn droid_usage_resets_baseline_when_totals_shrink() {
        let dir = tempfile::tempdir().unwrap();
        let settings = dir.path().join("s1.settings.json");
        write_settings(&settings, "m", 100, 20, 0, 0);
        let db = Database::memory().unwrap();
        let models = IndexMap::new();
        assert_eq!(sync(&db, dir.path(), &models).imported, 1);
        write_settings(&settings, "m", 10, 2, 0, 0);
        assert_eq!(sync(&db, dir.path(), &models).imported, 0);
        write_settings(&settings, "m", 30, 5, 0, 0);
        assert_eq!(sync(&db, dir.path(), &models).imported, 1);
        let imported = rows(&db);
        assert_eq!((imported[1].3, imported[1].4), (20, 3));
    }

    #[test]
    fn droid_usage_attributes_subagents_and_resolves_custom_models() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("child.jsonl"),
            "{\"type\":\"session_start\",\"id\":\"child\",\"callingSessionId\":\"parent\"}\n",
        )
        .unwrap();
        write_settings(
            &dir.path().join("child.settings.json"),
            "custom:My-Kimi-0",
            10,
            5,
            0,
            0,
        );
        let mut models = IndexMap::new();
        models.insert(
            "My-Kimi-0".to_string(),
            serde_json::json!({"model": "kimi-k3", "baseUrl": "https://example.test"}),
        );
        let db = Database::memory().unwrap();
        assert_eq!(sync(&db, dir.path(), &models).imported, 1);
        let imported = rows(&db);
        assert_eq!(imported[0].1, "parent");
        assert_eq!(imported[0].2, "kimi-k3");
    }

    #[test]
    fn droid_usage_skips_missing_directory_and_half_written_files() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::memory().unwrap();
        let models = IndexMap::new();
        assert_eq!(sync(&db, &dir.path().join("missing"), &models).imported, 0);
        fs::write(dir.path().join("s1.settings.json"), "{\"model\":").unwrap();
        let result = sync(&db, dir.path(), &models);
        assert_eq!(result.imported, 0);
        assert!(result.errors.is_empty());
        assert!(load_sync_cursors(&db).unwrap().is_empty());
    }
}
