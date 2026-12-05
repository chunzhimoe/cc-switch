//! Import per-call token usage from Devin CLI / Devin Desktop's local session store.
//!
//! Devin stores chats either in `<cli>/sessions.db` (SQLite, usually WAL) or, with
//! `DEVIN_SESSION_STORE=files`, in `<cli>/sessions/<session>/log.jsonl`. Assistant
//! messages carry one API call in `metadata.metrics`; Devin may write the same
//! `request_id` on several nodes, so imports are deduplicated by request id across
//! both stores. Rows are surfaced under app type `windsurf`, this fork's
//! Windsurf/Devin app.

use crate::database::{lock_conn, Database};
use crate::error::AppError;
use crate::proxy::usage::calculator::ModelPricing;
use crate::proxy::usage::parser::TokenUsage;
use crate::services::session_usage::{
    cost_columns, metadata_modified_nanos, parse_timestamp_millis, update_sync_state_on_conn,
    SessionSyncResult, SyncCursors,
};
use crate::services::sql_helpers::INPUT_TOKEN_SEMANTICS_FRESH;
use crate::services::usage_stats::find_model_pricing;
use rust_decimal::Decimal;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;

const DATA_SOURCE: &str = "devin_session";
/// Cursor key prefix; bump it to make every Devin source be read again.
const CURSOR_PREFIX: &str = "devin:v1:";

const DB_QUERY: &str = "SELECT m.row_id, m.session_id,
  json_extract(m.chat_message,'$.metadata.request_id'),
  json_extract(m.chat_message,'$.metadata.generation_model'),
  json_extract(m.chat_message,'$.metadata.created_at'),
  json_extract(m.chat_message,'$.metadata.metrics.input_tokens'),
  json_extract(m.chat_message,'$.metadata.metrics.output_tokens'),
  json_extract(m.chat_message,'$.metadata.metrics.cache_read_tokens'),
  json_extract(m.chat_message,'$.metadata.metrics.cache_creation_tokens'),
  json_extract(m.chat_message,'$.metadata.metrics.ttft_ms'),
  json_extract(m.chat_message,'$.metadata.metrics.total_time_ms')
FROM message_nodes m
WHERE m.row_id > ?1 AND json_valid(m.chat_message)
  AND json_extract(m.chat_message,'$.role') = 'assistant'
  AND json_extract(m.chat_message,'$.metadata.request_id') IS NOT NULL
  AND json_extract(m.chat_message,'$.metadata.metrics.input_tokens') IS NOT NULL
  AND json_extract(m.chat_message,'$.metadata.metrics.output_tokens') IS NOT NULL
ORDER BY m.row_id";

/// Devin's application data directory, mirroring the CLI's own choice.
fn devin_data_dir(
    home: &Path,
    os: &str,
    appdata: Option<PathBuf>,
    xdg_data_home: Option<PathBuf>,
) -> PathBuf {
    if os == "windows" {
        return appdata
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| home.join("AppData").join("Roaming"))
            .join("devin");
    }
    xdg_data_home
        .filter(|path| path.is_absolute())
        .unwrap_or_else(|| home.join(".local").join("share"))
        .join("devin")
}

/// CLI session directories: an explicit `DEVIN_SESSIONS_DIR` first, then the
/// default data directory, once when both are the same.
fn session_dirs(data_dir: &Path, sessions_dir_env: Option<PathBuf>) -> Vec<PathBuf> {
    let default = data_dir.join("cli");
    let mut dirs = Vec::new();
    if let Some(explicit) = sessions_dir_env.filter(|path| !path.as_os_str().is_empty()) {
        let explicit = explicit.join("cli");
        if explicit != default {
            dirs.push(explicit);
        }
    }
    dirs.push(default);
    dirs
}

pub(crate) fn sync_devin_usage(
    db: &Database,
    cursors: &SyncCursors,
) -> Result<SessionSyncResult, AppError> {
    let home = crate::config::get_home_dir();
    let data_dir = devin_data_dir(
        &home,
        std::env::consts::OS,
        std::env::var_os("APPDATA").map(PathBuf::from),
        std::env::var_os("XDG_DATA_HOME").map(PathBuf::from),
    );
    let dirs = session_dirs(
        &data_dir,
        std::env::var_os("DEVIN_SESSIONS_DIR").map(PathBuf::from),
    );
    sync_dirs_with_cursors(db, &dirs, cursors)
}

fn sync_dirs_with_cursors(
    db: &Database,
    dirs: &[PathBuf],
    cursors: &SyncCursors,
) -> Result<SessionSyncResult, AppError> {
    let mut result = SessionSyncResult::default();
    for dir in dirs {
        let db_path = dir.join("sessions.db");
        if db_path.exists() {
            match sync_db_source(db, &db_path, cursors) {
                Ok(part) => result.merge(part),
                Err(error) => result
                    .errors
                    .push(format!("Devin session DB {}: {error}", db_path.display())),
            }
        }

        let sessions_dir = dir.join("sessions");
        let entries = match fs::read_dir(&sessions_dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == ErrorKind::NotFound => continue,
            Err(error) => {
                result.errors.push(format!(
                    "Devin sessions directory {}: {}",
                    sessions_dir.display(),
                    error
                ));
                continue;
            }
        };
        let mut logs: Vec<PathBuf> = entries
            .flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
            .map(|entry| entry.path().join("log.jsonl"))
            .collect();
        logs.sort();
        for path in logs {
            if !path.exists() {
                continue;
            }
            match sync_file_source(db, &path, cursors) {
                Ok(part) => result.merge(part),
                Err(error) => result
                    .errors
                    .push(format!("Devin session log {}: {error}", path.display())),
            }
        }
    }
    Ok(result)
}

struct DevinCall {
    request_id: String,
    model: String,
    usage: TokenUsage,
    created_ms: i64,
    session_id: String,
    ttft_ms: Option<i64>,
    total_time_ms: Option<i64>,
}

struct DbUsageRow {
    session_id: Option<String>,
    request_id: Option<String>,
    generation_model: Option<String>,
    created_at: Option<String>,
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    cache_read_tokens: Option<i64>,
    cache_creation_tokens: Option<i64>,
    ttft_ms: Option<i64>,
    total_time_ms: Option<i64>,
}

fn clamp_token(value: Option<i64>) -> u32 {
    value.unwrap_or(0).clamp(0, u32::MAX as i64) as u32
}

#[allow(clippy::too_many_arguments)]
fn valid_call(
    session_id: String,
    request_id: Option<&str>,
    generation_model: Option<&str>,
    created_at: Option<&str>,
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    cache_read_tokens: Option<i64>,
    cache_creation_tokens: Option<i64>,
    ttft_ms: Option<i64>,
    total_time_ms: Option<i64>,
) -> Option<DevinCall> {
    let request_id = request_id?.trim();
    if request_id.is_empty() {
        return None;
    }
    let created_ms = parse_timestamp_millis(created_at?)?;
    let input = clamp_token(Some(input_tokens?));
    let output = clamp_token(Some(output_tokens?));
    let cache_read = clamp_token(cache_read_tokens);
    let cache_creation = clamp_token(cache_creation_tokens);
    if input == 0 && output == 0 && cache_read == 0 && cache_creation == 0 {
        return None;
    }
    let model = generation_model
        .map(str::trim)
        .filter(|model| !model.is_empty())
        .unwrap_or("unknown")
        .to_string();
    Some(DevinCall {
        request_id: request_id.to_string(),
        model: model.clone(),
        usage: TokenUsage {
            input_tokens: input,
            output_tokens: output,
            cache_read_tokens: cache_read,
            cache_creation_tokens: cache_creation,
            cache_creation_1h_tokens: 0,
            model: Some(model),
            message_id: None,
        },
        created_ms,
        session_id,
        ttft_ms,
        total_time_ms,
    })
}

impl DbUsageRow {
    fn into_call(self) -> Option<DevinCall> {
        valid_call(
            self.session_id.unwrap_or_default(),
            self.request_id.as_deref(),
            self.generation_model.as_deref(),
            self.created_at.as_deref(),
            self.input_tokens,
            self.output_tokens,
            self.cache_read_tokens,
            self.cache_creation_tokens,
            self.ttft_ms,
            self.total_time_ms,
        )
    }
}

fn wal_path(db_path: &Path) -> PathBuf {
    let mut path = db_path.as_os_str().to_os_string();
    path.push("-wal");
    PathBuf::from(path)
}

fn source_modified(db_path: &Path) -> Result<i64, AppError> {
    let metadata = fs::metadata(db_path).map_err(|error| AppError::io(db_path, error))?;
    let mut modified = metadata_modified_nanos(&metadata);
    let wal = wal_path(db_path);
    if let Ok(wal_metadata) = fs::metadata(&wal) {
        modified = modified.max(metadata_modified_nanos(&wal_metadata));
    }
    Ok(modified)
}

fn message_nodes_table_exists(conn: &rusqlite::Connection) -> Result<bool, AppError> {
    let exists: i64 = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'message_nodes')",
        [],
        |row| row.get(0),
    )?;
    Ok(exists != 0)
}

struct DbRead {
    rows: Vec<DbUsageRow>,
    max_row_id: i64,
    table_exists: bool,
}

fn read_db_rows(db_path: &Path, cursor_offset: i64) -> Result<DbRead, AppError> {
    let conn =
        rusqlite::Connection::open_with_flags(db_path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    if !message_nodes_table_exists(&conn)? {
        return Ok(DbRead {
            rows: Vec::new(),
            max_row_id: 0,
            table_exists: false,
        });
    }

    let tx = conn.unchecked_transaction()?;
    let max_row_id: i64 = tx.query_row(
        "SELECT COALESCE(MAX(row_id),0) FROM message_nodes",
        [],
        |row| row.get(0),
    )?;
    let start_row = if max_row_id < cursor_offset {
        0
    } else {
        cursor_offset
    };
    let rows = {
        let mut stmt = tx.prepare(DB_QUERY)?;
        let rows = stmt.query_map([start_row], |row| {
            Ok(DbUsageRow {
                session_id: row.get(1)?,
                request_id: row.get(2)?,
                generation_model: row.get(3)?,
                created_at: row.get(4)?,
                input_tokens: row.get(5)?,
                output_tokens: row.get(6)?,
                cache_read_tokens: row.get(7)?,
                cache_creation_tokens: row.get(8)?,
                ttft_ms: row.get(9)?,
                total_time_ms: row.get(10)?,
            })
        })?;
        rows.collect::<Result<Vec<_>, rusqlite::Error>>()?
    };
    tx.commit()?;
    Ok(DbRead {
        rows,
        max_row_id,
        table_exists: true,
    })
}

fn sync_db_source(
    db: &Database,
    db_path: &Path,
    cursors: &SyncCursors,
) -> Result<SessionSyncResult, AppError> {
    let modified = source_modified(db_path)?;
    let key = format!("{CURSOR_PREFIX}db:{}", db_path.to_string_lossy());
    let cursor = cursors.get(&key);
    if cursor.is_some_and(|cursor| cursor.last_modified == modified) {
        return Ok(SessionSyncResult::default());
    }
    let cursor_offset = cursor.map_or(0, |cursor| cursor.last_line_offset);
    let read = read_db_rows(db_path, cursor_offset)?;
    let mut result = SessionSyncResult {
        files_scanned: 1,
        ..Default::default()
    };
    if !read.table_exists {
        return Ok(result);
    }
    let calls: Vec<DevinCall> = read
        .rows
        .into_iter()
        .filter_map(DbUsageRow::into_call)
        .collect();

    let mut conn = lock_conn!(db.conn);
    let tx = conn.transaction()?;
    insert_calls(&tx, &calls, &mut result)?;
    update_sync_state_on_conn(&tx, &key, modified, read.max_row_id)?;
    tx.commit()?;
    Ok(result)
}

fn message_call(session_id: String, message: &Value) -> Option<DevinCall> {
    if message.get("role").and_then(Value::as_str) != Some("assistant") {
        return None;
    }
    let metadata = message.get("metadata")?;
    let metrics = metadata.get("metrics")?;
    let number = |key: &str| metrics.get(key).and_then(Value::as_i64);
    valid_call(
        session_id,
        metadata.get("request_id").and_then(Value::as_str),
        metadata.get("generation_model").and_then(Value::as_str),
        metadata.get("created_at").and_then(Value::as_str),
        number("input_tokens"),
        number("output_tokens"),
        number("cache_read_tokens"),
        number("cache_creation_tokens"),
        number("ttft_ms"),
        number("total_time_ms"),
    )
}

fn parse_file_calls(path: &Path, bytes: &[u8]) -> Vec<DevinCall> {
    let session_id = path
        .parent()
        .and_then(Path::file_name)
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let text = String::from_utf8_lossy(bytes);
    text.lines()
        .filter_map(|line| {
            let line = line.trim();
            if line.is_empty() {
                return None;
            }
            let value = serde_json::from_str::<Value>(line).ok()?;
            if value.get("kind").and_then(Value::as_str) != Some("node") {
                return None;
            }
            message_call(session_id.clone(), value.pointer("/node/message")?)
        })
        .collect()
}

fn sync_file_source(
    db: &Database,
    path: &Path,
    cursors: &SyncCursors,
) -> Result<SessionSyncResult, AppError> {
    let metadata = fs::metadata(path).map_err(|error| AppError::io(path, error))?;
    let modified = metadata_modified_nanos(&metadata);
    let size = metadata.len() as i64;
    let key = format!("{CURSOR_PREFIX}file:{}", path.to_string_lossy());
    if cursors
        .get(&key)
        .is_some_and(|cursor| cursor.last_modified == modified && cursor.last_line_offset == size)
    {
        return Ok(SessionSyncResult::default());
    }
    let bytes = fs::read(path).map_err(|error| AppError::io(path, error))?;
    let calls = parse_file_calls(path, &bytes);
    let mut result = SessionSyncResult {
        files_scanned: 1,
        ..Default::default()
    };

    let mut conn = lock_conn!(db.conn);
    let tx = conn.transaction()?;
    insert_calls(&tx, &calls, &mut result)?;
    update_sync_state_on_conn(&tx, &key, modified, size)?;
    tx.commit()?;
    Ok(result)
}

fn insert_calls(
    conn: &rusqlite::Connection,
    calls: &[DevinCall],
    result: &mut SessionSyncResult,
) -> Result<(), AppError> {
    let mut pricing_cache: HashMap<String, Option<ModelPricing>> = HashMap::new();
    for call in calls {
        let request_id = format!("devin:{}", call.request_id);
        if conn.execute(
            "INSERT OR IGNORE INTO session_usage_dedup (data_source, request_id, semantic_id, has_entry_id) VALUES (?1, ?2, ?2, 1)",
            rusqlite::params![DATA_SOURCE, request_id],
        )? == 0
        {
            result.skipped += 1;
            continue;
        }
        let pricing = pricing_cache
            .entry(call.model.clone())
            .or_insert_with(|| find_model_pricing(conn, &call.model))
            .as_ref();
        let amounts = cost_columns("windsurf", &call.usage, pricing, Decimal::ONE);
        let inserted = conn.execute(
            "INSERT OR IGNORE INTO proxy_request_logs (
                request_id, provider_id, app_type, model, request_model,
                input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
                input_cost_usd, output_cost_usd, cache_read_cost_usd, cache_creation_cost_usd, total_cost_usd,
                latency_ms, first_token_ms, duration_ms, status_code, session_id,
                provider_type, is_streaming, cost_multiplier, created_at, data_source, input_token_semantics
            ) VALUES (?1, '_devin_session', 'windsurf', ?2, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 200, ?15, ?16, 1, '1', ?17, ?16, ?18)",
            rusqlite::params![
                request_id,
                call.model,
                call.usage.input_tokens,
                call.usage.output_tokens,
                call.usage.cache_read_tokens,
                call.usage.cache_creation_tokens,
                amounts[0],
                amounts[1],
                amounts[2],
                amounts[3],
                amounts[4],
                call.total_time_ms.unwrap_or(0),
                call.ttft_ms,
                call.total_time_ms,
                call.session_id,
                DATA_SOURCE,
                call.created_ms / 1000,
                INPUT_TOKEN_SEMANTICS_FRESH,
            ],
        )?;
        if inserted > 0 {
            result.imported += 1;
        } else {
            result.skipped += 1;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::session_usage::load_sync_cursors;
    use serde_json::json;

    fn sync_dirs(db: &Database, dirs: &[PathBuf]) -> Result<SessionSyncResult, AppError> {
        sync_dirs_with_cursors(db, dirs, &load_sync_cursors(db)?)
    }

    #[allow(clippy::too_many_arguments)]
    fn assistant_message(
        request_id: &str,
        model: &str,
        input: i64,
        output: i64,
        cache_read: i64,
        cache_write: i64,
        ttft: Option<i64>,
        total: Option<i64>,
    ) -> Value {
        json!({
            "role": "assistant",
            "metadata": {
                "request_id": request_id,
                "generation_model": model,
                "created_at": "2026-12-05T11:27:47.243467Z",
                "metrics": {
                    "ttft_ms": ttft,
                    "total_time_ms": total,
                    "input_tokens": input,
                    "output_tokens": output,
                    "cache_read_tokens": cache_read,
                    "cache_creation_tokens": cache_write
                }
            }
        })
    }

    fn create_devin_db(path: &Path) -> rusqlite::Connection {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        let conn = rusqlite::Connection::open(path).unwrap();
        conn.execute_batch(
            "CREATE TABLE sessions(
                id TEXT PRIMARY KEY,
                working_directory TEXT,
                model TEXT,
                last_activity_at INTEGER
            );
            CREATE TABLE message_nodes(
                row_id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT,
                node_id TEXT,
                parent_node_id TEXT,
                chat_message TEXT,
                created_at INTEGER,
                metadata TEXT
            );",
        )
        .unwrap();
        conn
    }

    fn insert_session(conn: &rusqlite::Connection, id: &str) {
        conn.execute(
            "INSERT INTO sessions(id, working_directory, model, last_activity_at) VALUES (?1, '/tmp/ws', 'swe-2-high', 1)",
            [id],
        )
        .unwrap();
    }

    fn insert_node(conn: &rusqlite::Connection, session_id: &str, node_id: &str, message: &Value) {
        conn.execute(
            "INSERT INTO message_nodes(session_id, node_id, parent_node_id, chat_message, created_at, metadata)
             VALUES (?1, ?2, NULL, ?3, 1765000000, NULL)",
            rusqlite::params![session_id, node_id, message.to_string()],
        )
        .unwrap();
    }

    #[derive(Debug, PartialEq)]
    struct StoredRow {
        request_id: String,
        provider_id: String,
        app_type: String,
        model: String,
        request_model: String,
        input_tokens: i64,
        output_tokens: i64,
        cache_read_tokens: i64,
        cache_creation_tokens: i64,
        latency_ms: i64,
        first_token_ms: Option<i64>,
        duration_ms: Option<i64>,
        session_id: String,
        provider_type: String,
        created_at: i64,
        data_source: String,
        input_token_semantics: i64,
    }

    fn rows(db: &Database) -> Vec<StoredRow> {
        let conn = db.conn.lock().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT request_id, provider_id, app_type, model, request_model,
                        input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
                        latency_ms, first_token_ms, duration_ms, session_id, provider_type,
                        created_at, data_source, input_token_semantics
                 FROM proxy_request_logs WHERE data_source = 'devin_session' ORDER BY request_id",
            )
            .unwrap();
        stmt.query_map([], |row| {
            Ok(StoredRow {
                request_id: row.get(0)?,
                provider_id: row.get(1)?,
                app_type: row.get(2)?,
                model: row.get(3)?,
                request_model: row.get(4)?,
                input_tokens: row.get(5)?,
                output_tokens: row.get(6)?,
                cache_read_tokens: row.get(7)?,
                cache_creation_tokens: row.get(8)?,
                latency_ms: row.get(9)?,
                first_token_ms: row.get(10)?,
                duration_ms: row.get(11)?,
                session_id: row.get(12)?,
                provider_type: row.get(13)?,
                created_at: row.get(14)?,
                data_source: row.get(15)?,
                input_token_semantics: row.get(16)?,
            })
        })
        .unwrap()
        .map(Result::unwrap)
        .collect()
    }

    fn reset_cursor_mtime(db: &Database, key: &str) {
        let conn = db.conn.lock().unwrap();
        conn.execute(
            "UPDATE session_log_sync SET last_modified = 0 WHERE file_path = ?1",
            [key],
        )
        .unwrap();
    }

    #[test]
    fn path_helpers_follow_devin_platform_rules() {
        let home = Path::new("/h");
        assert_eq!(
            devin_data_dir(home, "linux", None, None),
            Path::new("/h/.local/share/devin")
        );
        let xdg = std::env::temp_dir().join("xdg");
        assert_eq!(
            devin_data_dir(home, "macos", None, Some(xdg.clone())),
            xdg.join("devin")
        );
        assert_eq!(
            devin_data_dir(home, "linux", None, Some(PathBuf::from("relative"))),
            Path::new("/h/.local/share/devin")
        );
        assert_eq!(
            devin_data_dir(home, "windows", Some(PathBuf::from("/appdata")), None),
            Path::new("/appdata/devin")
        );
        assert_eq!(
            devin_data_dir(home, "windows", None, None),
            Path::new("/h/AppData/Roaming/devin")
        );

        let data = Path::new("/data/devin");
        assert_eq!(
            session_dirs(data, None),
            vec![PathBuf::from("/data/devin/cli")]
        );
        assert_eq!(
            session_dirs(data, Some(PathBuf::from("/sessions"))),
            vec![
                PathBuf::from("/sessions/cli"),
                PathBuf::from("/data/devin/cli")
            ]
        );
        assert_eq!(
            session_dirs(data, Some(PathBuf::from("/data/devin"))),
            vec![PathBuf::from("/data/devin/cli")]
        );
        assert_eq!(
            session_dirs(data, Some(PathBuf::new())),
            vec![PathBuf::from("/data/devin/cli")]
        );
    }

    #[test]
    fn imports_db_calls_once_and_resumes_after_new_nodes() {
        let temp = tempfile::tempdir().unwrap();
        let cli = temp.path().join("cli");
        let db_path = cli.join("sessions.db");
        {
            let source = create_devin_db(&db_path);
            insert_session(&source, "s1");
            let first = assistant_message(
                "req-a",
                " claude-opus-5-5-high ",
                2,
                396,
                70014,
                1724,
                None,
                Some(3945),
            );
            for node in ["n1", "n2", "n3"] {
                insert_node(&source, "s1", node, &first);
            }
            insert_node(
                &source,
                "s1",
                "n4",
                &assistant_message("req-b", "swe-2-high", 10, 20, 0, 5, Some(300), Some(1200)),
            );
            insert_node(
                &source,
                "s1",
                "n5",
                &json!({"role": "user", "metadata": {}}),
            );
            insert_node(
                &source,
                "s1",
                "n6",
                &json!({"role": "assistant", "metadata": {"request_id": "no-metrics"}}),
            );
            insert_node(
                &source,
                "s1",
                "n7",
                &assistant_message("zero", "swe-2-high", 0, 0, 0, 0, None, None),
            );
        }

        let db = Database::memory().unwrap();
        let dirs = vec![cli.clone()];
        let first = sync_dirs(&db, &dirs).unwrap();
        assert_eq!((first.imported, first.files_scanned), (2, 1));
        let stored = rows(&db);
        assert_eq!(stored.len(), 2);
        assert_eq!(
            stored[0],
            StoredRow {
                request_id: "devin:req-a".into(),
                provider_id: "_devin_session".into(),
                app_type: "windsurf".into(),
                model: "claude-opus-5-5-high".into(),
                request_model: "claude-opus-5-5-high".into(),
                input_tokens: 2,
                output_tokens: 396,
                cache_read_tokens: 70014,
                cache_creation_tokens: 1724,
                latency_ms: 3945,
                first_token_ms: None,
                duration_ms: Some(3945),
                session_id: "s1".into(),
                provider_type: "devin_session".into(),
                created_at: 1796470067,
                data_source: "devin_session".into(),
                input_token_semantics: INPUT_TOKEN_SEMANTICS_FRESH,
            }
        );
        assert_eq!(stored[1].request_id, "devin:req-b");
        assert_eq!(stored[1].first_token_ms, Some(300));
        assert_eq!(stored[1].duration_ms, Some(1200));

        let unchanged = sync_dirs(&db, &dirs).unwrap();
        assert_eq!((unchanged.imported, unchanged.files_scanned), (0, 0));

        {
            let source = rusqlite::Connection::open(&db_path).unwrap();
            insert_node(
                &source,
                "s1",
                "n8",
                &assistant_message("req-c", "swe-2-high", 3, 4, 0, 0, None, Some(20)),
            );
            insert_node(
                &source,
                "s1",
                "n9",
                &assistant_message(
                    "req-a",
                    "claude-opus-5-5-high",
                    2,
                    396,
                    70014,
                    1724,
                    None,
                    Some(3945),
                ),
            );
        }
        let key = format!("{CURSOR_PREFIX}db:{}", db_path.to_string_lossy());
        reset_cursor_mtime(&db, &key);
        let second = sync_dirs(&db, &dirs).unwrap();
        assert_eq!(second.imported, 1);
        assert!(second.skipped >= 1);
        assert_eq!(rows(&db).len(), 3);
    }

    fn node_line(message: &Value) -> String {
        json!({"kind": "node", "node": {"message": message}}).to_string()
    }

    #[test]
    fn imports_file_calls_and_deduplicates_across_db_and_files() {
        let temp = tempfile::tempdir().unwrap();
        let cli = temp.path().join("cli");
        let db_path = cli.join("sessions.db");
        {
            let source = create_devin_db(&db_path);
            insert_session(&source, "shared");
            insert_node(
                &source,
                "shared",
                "db1",
                &assistant_message("req-shared", "swe-2-high", 8, 9, 0, 0, None, Some(100)),
            );
        }
        let session_dir = cli.join("sessions").join("shared");
        fs::create_dir_all(&session_dir).unwrap();
        let file_message =
            assistant_message("req-file", "swe-2-high", 4, 5, 6, 0, Some(10), Some(50));
        fs::write(
            session_dir.join("log.jsonl"),
            [
                node_line(&assistant_message(
                    "req-shared",
                    "swe-2-high",
                    8,
                    9,
                    0,
                    0,
                    None,
                    Some(100),
                )),
                node_line(&file_message),
                node_line(&file_message),
                "not json".to_string(),
                json!({"kind": "other", "node": {"message": file_message}}).to_string(),
                node_line(&json!({"role": "user", "metadata": {}})),
            ]
            .join("\n"),
        )
        .unwrap();

        let db = Database::memory().unwrap();
        let dirs = vec![cli.clone()];
        let result = sync_dirs(&db, &dirs).unwrap();
        assert_eq!((result.imported, result.files_scanned), (2, 2));
        assert!(result.skipped >= 2);
        assert_eq!(
            rows(&db)
                .into_iter()
                .map(|row| row.request_id)
                .collect::<Vec<_>>(),
            vec!["devin:req-file".to_string(), "devin:req-shared".to_string()]
        );
        assert_eq!(sync_dirs(&db, &dirs).unwrap().files_scanned, 0);
    }

    #[test]
    fn recreated_db_rescans_from_zero_but_dedup_preserves_counts() {
        let temp = tempfile::tempdir().unwrap();
        let cli = temp.path().join("cli");
        let db_path = cli.join("sessions.db");
        {
            let source = create_devin_db(&db_path);
            insert_session(&source, "s1");
            let old = assistant_message("req-old", "swe-2-high", 1, 2, 0, 0, None, Some(10));
            for node in ["a", "b", "c"] {
                insert_node(&source, "s1", node, &old);
            }
        }
        let db = Database::memory().unwrap();
        let dirs = vec![cli.clone()];
        assert_eq!(sync_dirs(&db, &dirs).unwrap().imported, 1);

        fs::remove_file(&db_path).unwrap();
        {
            let source = create_devin_db(&db_path);
            insert_session(&source, "s1");
            insert_node(
                &source,
                "s1",
                "new-a",
                &assistant_message("req-old", "swe-2-high", 1, 2, 0, 0, None, Some(10)),
            );
            insert_node(
                &source,
                "s1",
                "new-b",
                &assistant_message("req-new", "swe-2-high", 3, 4, 0, 0, None, Some(20)),
            );
        }
        let key = format!("{CURSOR_PREFIX}db:{}", db_path.to_string_lossy());
        reset_cursor_mtime(&db, &key);
        let result = sync_dirs(&db, &dirs).unwrap();
        assert_eq!(result.imported, 1);
        assert!(result.skipped >= 1);
        assert_eq!(
            rows(&db)
                .into_iter()
                .map(|row| row.request_id)
                .collect::<Vec<_>>(),
            vec!["devin:req-new".to_string(), "devin:req-old".to_string()]
        );
    }
}
