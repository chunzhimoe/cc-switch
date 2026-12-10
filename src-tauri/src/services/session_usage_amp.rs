//! 导入 Amp 的用量。Amp 把线程存在云端，本地只有部分版本会留 `threads/*.json`：
//!
//! - 本地：`$XDG_DATA_HOME/amp/threads/T-*.json`（默认 `~/.local/share/amp/threads`），
//!   按文件 mtime/大小增量重读。
//! - 云端：`amp threads list --json` 列出线程和 `updated`，只对 `updated` 变了的线程跑
//!   `amp threads export <id>`。每轮最多导出 [`MAX_EXPORTS_PER_RUN`] 个，旧的先导。
//!
//! 每条 assistant 消息的 `usage` 是一次请求：`inputTokens` 不含缓存，缓存读写单列
//! （`totalInputTokens` 是三者之和，不用）。按 `amp:<thread>:<messageId>` 去重，本地和
//! 云端导出的同一条消息只会入库一次。没完成（`state.type != complete`）或太新的消息
//! 先不入库，这个线程也不推进游标，下一轮重读。`credits` 不是美元，不当作费用。
use crate::database::{lock_conn, Database};
use crate::error::AppError;
use crate::proxy::usage::parser::TokenUsage;
use crate::services::{
    session_usage::{
        cost_columns, metadata_modified_nanos, update_sync_state_on_conn, SessionSyncResult,
        SyncCursors,
    },
    sql_helpers::INPUT_TOKEN_SEMANTICS_FRESH,
    usage_stats::find_model_pricing,
};
use rust_decimal::Decimal;
use serde_json::Value;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const DATA_SOURCE: &str = "amp_session";
const PROVIDER_ID: &str = "_amp_session";
const LOCAL_CURSOR_PREFIX: &str = "amp:v1:file:";
const CLOUD_CURSOR_PREFIX: &str = "amp:v1:cloud:";
const MAX_EXPORTS_PER_RUN: usize = 20;
const LIST_PAGE_SIZE: usize = 200;
const MAX_LIST_OFFSET: usize = 100_000;
const CLI_TIMEOUT: Duration = Duration::from_secs(30);
const RUN_BUDGET: Duration = Duration::from_secs(60);
const MAX_THREAD_BYTES: u64 = 32 * 1024 * 1024;
/// 刚写完的消息可能还会被改（流式结束前 usage 会变），等它稳定一会儿再入库。
const SETTLE_MS: i64 = 120_000;

pub(crate) fn sync_amp_usage(
    db: &Database,
    cursors: &SyncCursors,
) -> Result<SessionSyncResult, AppError> {
    let now_ms = chrono::Utc::now().timestamp_millis();
    let mut result = sync_local_threads(
        db,
        &crate::amp_config::get_amp_data_dir().join("threads"),
        cursors,
        now_ms,
    )?;
    if let Some(program) = crate::commands::misc::tool_discovery::locate_cli_for_terminal("amp") {
        let cli = AmpCli { program };
        result.merge(sync_cloud_threads(db, &cli, cursors, now_ms));
    }
    Ok(result)
}

// ============================================================================
// 解析
// ============================================================================

#[derive(Debug, Clone, PartialEq)]
struct Entry {
    request_id: String,
    thread_id: String,
    model: String,
    usage: TokenUsage,
    created_ms: i64,
}

#[derive(Debug, Default)]
struct ParsedThread {
    entries: Vec<Entry>,
    /// 有消息还没完成或还在稳定期：这一轮不推进游标。
    incomplete: bool,
}

fn is_thread_id(id: &str) -> bool {
    id.len() > 2
        && id.len() <= 122
        && id.starts_with("T-")
        && id[2..]
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn parse_time_ms(value: &Value) -> Option<i64> {
    let ms = match value {
        Value::String(text) => chrono::DateTime::parse_from_rfc3339(text)
            .ok()
            .map(|time| time.timestamp_millis())
            .or_else(|| text.parse::<i64>().ok()),
        Value::Number(number) => number
            .as_i64()
            .or_else(|| number.as_f64().map(|n| n as i64)),
        _ => None,
    };
    ms.filter(|ms| *ms > 946_684_800_000)
}

fn token(usage: &Value, key: &str) -> Option<u32> {
    match usage.get(key) {
        None | Some(Value::Null) => Some(0),
        Some(value) => value
            .as_u64()
            .filter(|n| *n <= 100_000_000)
            .map(|n| n as u32),
    }
}

fn parse_thread(thread: &Value, now_ms: i64) -> Option<ParsedThread> {
    let thread_id = thread.get("id").and_then(Value::as_str)?;
    if !is_thread_id(thread_id) {
        return None;
    }
    let mut parsed = ParsedThread::default();
    let mut last_user_sent: Option<i64> = None;
    let messages = thread
        .get("messages")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default();
    for message in messages {
        match message.get("role").and_then(Value::as_str) {
            Some("user") => {
                if let Some(sent) = message
                    .get("meta")
                    .and_then(|meta| meta.get("sentAt"))
                    .and_then(parse_time_ms)
                {
                    last_user_sent = Some(sent);
                }
                continue;
            }
            Some("assistant") => {}
            _ => continue,
        }
        let Some(usage) = message.get("usage").filter(|usage| usage.is_object()) else {
            continue;
        };
        let state = message
            .get("state")
            .and_then(|state| state.get("type"))
            .and_then(Value::as_str);
        if state.is_some_and(|state| state != "complete") {
            parsed.incomplete = true;
            continue;
        }
        let message_id = match message.get("messageId") {
            Some(Value::Number(number)) => number.to_string(),
            Some(Value::String(text)) if !text.is_empty() => text.clone(),
            _ => continue,
        };
        let (Some(input), Some(output), Some(cache_read), Some(cache_write)) = (
            token(usage, "inputTokens"),
            token(usage, "outputTokens"),
            token(usage, "cacheReadInputTokens"),
            token(usage, "cacheCreationInputTokens"),
        ) else {
            continue;
        };
        if input == 0 && output == 0 && cache_read == 0 && cache_write == 0 {
            continue;
        }
        let Some(created_ms) = usage
            .get("timestamp")
            .and_then(parse_time_ms)
            .or_else(|| message.get("createdAt").and_then(parse_time_ms))
            .or(last_user_sent)
        else {
            continue;
        };
        if created_ms > now_ms - SETTLE_MS {
            parsed.incomplete = true;
            continue;
        }
        let model = usage
            .get("model")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|model| !model.is_empty() && model.len() <= 256)
            .unwrap_or("unknown")
            .to_string();
        parsed.entries.push(Entry {
            request_id: format!("amp:{thread_id}:{message_id}"),
            thread_id: thread_id.to_string(),
            usage: TokenUsage {
                input_tokens: input,
                output_tokens: output,
                cache_read_tokens: cache_read,
                cache_creation_tokens: cache_write,
                cache_creation_1h_tokens: 0,
                model: Some(model.clone()),
                message_id: Some(message_id),
            },
            model,
            created_ms,
        });
    }
    Some(parsed)
}

fn insert_entries(
    tx: &rusqlite::Transaction<'_>,
    entries: &[Entry],
    result: &mut SessionSyncResult,
) -> Result<(), AppError> {
    for entry in entries {
        if tx.execute(
            "INSERT OR IGNORE INTO session_usage_dedup (data_source, request_id, semantic_id, has_entry_id) VALUES (?1, ?2, ?2, 1)",
            [DATA_SOURCE, &entry.request_id],
        )? == 0
        {
            result.skipped += 1;
            continue;
        }
        let usage = &entry.usage;
        let amounts = cost_columns(
            "amp",
            usage,
            find_model_pricing(tx, &entry.model).as_ref(),
            Decimal::ONE,
        );
        tx.execute(
            "INSERT OR IGNORE INTO proxy_request_logs (
                request_id, provider_id, app_type, model, request_model, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
                input_cost_usd, output_cost_usd, cache_read_cost_usd, cache_creation_cost_usd, total_cost_usd,
                latency_ms, status_code, session_id, provider_type, is_streaming, cost_multiplier, created_at, data_source, input_token_semantics
            ) VALUES (?1, ?2, 'amp', ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 0, 200, ?13, ?14, 1, '1', ?15, ?14, ?16)",
            rusqlite::params![
                entry.request_id,
                PROVIDER_ID,
                entry.model,
                usage.input_tokens,
                usage.output_tokens,
                usage.cache_read_tokens,
                usage.cache_creation_tokens,
                amounts[0],
                amounts[1],
                amounts[2],
                amounts[3],
                amounts[4],
                entry.thread_id,
                DATA_SOURCE,
                entry.created_ms / 1000,
                INPUT_TOKEN_SEMANTICS_FRESH,
            ],
        )?;
        result.imported += 1;
    }
    Ok(())
}

// ============================================================================
// 本地线程文件
// ============================================================================

fn sync_local_threads(
    db: &Database,
    threads: &Path,
    cursors: &SyncCursors,
    now_ms: i64,
) -> Result<SessionSyncResult, AppError> {
    let mut result = SessionSyncResult::default();
    let Ok(entries) = fs::read_dir(threads) else {
        return Ok(result);
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "json") && path.is_file())
        .collect();
    files.sort();
    for path in files {
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        if meta.len() > MAX_THREAD_BYTES {
            continue;
        }
        let modified = metadata_modified_nanos(&meta);
        let key = format!("{LOCAL_CURSOR_PREFIX}{}", path.to_string_lossy());
        if cursors
            .get(&key)
            .is_some_and(|c| c.last_modified == modified && c.last_line_offset == meta.len() as i64)
        {
            continue;
        }
        let Ok(contents) = fs::read(&path) else {
            continue;
        };
        // 正在写的文件可能解析不了，下一轮再读。
        let Ok(thread) = serde_json::from_slice::<Value>(&contents) else {
            continue;
        };
        let Some(parsed) = parse_thread(&thread, now_ms) else {
            continue;
        };
        result.files_scanned += 1;
        let mut conn = lock_conn!(db.conn);
        let tx = conn.transaction()?;
        insert_entries(&tx, &parsed.entries, &mut result)?;
        if !parsed.incomplete {
            update_sync_state_on_conn(&tx, &key, modified, meta.len() as i64)?;
        }
        tx.commit()?;
    }
    Ok(result)
}

// ============================================================================
// 云端线程（经 amp CLI）
// ============================================================================

trait ThreadSource {
    fn run(&self, args: &[&str]) -> Result<Vec<u8>, String>;
}

struct AmpCli {
    program: PathBuf,
}

impl ThreadSource for AmpCli {
    fn run(&self, args: &[&str]) -> Result<Vec<u8>, String> {
        let mut command = Command::new(&self.program);
        command
            .args(args)
            .env("AMP_SKIP_UPDATE_CHECK", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = command.spawn().map_err(|error| error.to_string())?;
        let mut stdout = child.stdout.take().ok_or("amp stdout unavailable")?;
        // 输出可能有几十 MB，必须边跑边读，否则管道写满后子进程卡住。
        let reader = std::thread::spawn(move || {
            let mut buffer = Vec::new();
            let _ = stdout
                .by_ref()
                .take(MAX_THREAD_BYTES)
                .read_to_end(&mut buffer);
            buffer
        });
        let started = Instant::now();
        let status = loop {
            match child.try_wait().map_err(|error| error.to_string())? {
                Some(status) => break status,
                None if started.elapsed() > CLI_TIMEOUT => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!("amp {} timed out", args.join(" ")));
                }
                None => std::thread::sleep(Duration::from_millis(50)),
            }
        };
        let output = reader.join().map_err(|_| "amp output reader panicked")?;
        if !status.success() {
            return Err(format!("amp {} exited with {status}", args.join(" ")));
        }
        Ok(output)
    }
}

fn list_threads(
    source: &dyn ThreadSource,
    deadline: Instant,
) -> Result<Vec<(String, String)>, String> {
    let mut threads = Vec::new();
    let mut offset = 0;
    while offset <= MAX_LIST_OFFSET && Instant::now() < deadline {
        let limit = LIST_PAGE_SIZE.to_string();
        let start = offset.to_string();
        let output = source.run(&[
            "threads",
            "list",
            "--json",
            "--include-archived",
            "--limit",
            &limit,
            "--offset",
            &start,
        ])?;
        let page: Value = serde_json::from_slice(&output)
            .map_err(|error| format!("amp threads list: {error}"))?;
        let page = page.as_array().ok_or("amp threads list: not an array")?;
        for item in page {
            let (Some(id), Some(updated)) = (
                item.get("id").and_then(Value::as_str),
                item.get("updated").and_then(Value::as_str),
            ) else {
                continue;
            };
            if is_thread_id(id) {
                threads.push((id.to_string(), updated.to_string()));
            }
        }
        if page.len() < LIST_PAGE_SIZE {
            break;
        }
        offset += LIST_PAGE_SIZE;
    }
    Ok(threads)
}

fn sync_cloud_threads(
    db: &Database,
    source: &dyn ThreadSource,
    cursors: &SyncCursors,
    now_ms: i64,
) -> SessionSyncResult {
    let mut result = SessionSyncResult::default();
    let deadline = Instant::now() + RUN_BUDGET;
    let threads = match list_threads(source, deadline) {
        Ok(threads) => threads,
        Err(error) => {
            // 没登录、离线时 amp 会失败：这是常态，不算同步错误。
            log::debug!("Amp thread list unavailable: {error}");
            return result;
        }
    };
    let mut changed: Vec<(String, String)> = threads
        .into_iter()
        .filter(|(id, updated)| {
            cursors
                .get(&format!("{CLOUD_CURSOR_PREFIX}{id}"))
                .and_then(|cursor| cursor.parser_state.as_deref())
                != Some(updated.as_str())
        })
        .collect();
    changed.sort_by(|a, b| a.1.cmp(&b.1));
    for (id, updated) in changed.into_iter().take(MAX_EXPORTS_PER_RUN) {
        if Instant::now() >= deadline {
            break;
        }
        match sync_cloud_thread(db, source, &id, &updated, now_ms) {
            Ok(part) => result.merge(part),
            Err(error) => result.errors.push(format!("Amp thread {id}: {error}")),
        }
    }
    result
}

fn sync_cloud_thread(
    db: &Database,
    source: &dyn ThreadSource,
    id: &str,
    updated: &str,
    now_ms: i64,
) -> Result<SessionSyncResult, AppError> {
    let mut result = SessionSyncResult {
        files_scanned: 1,
        ..Default::default()
    };
    let output = source
        .run(&["threads", "export", id])
        .map_err(AppError::Message)?;
    let thread: Value = serde_json::from_slice(&output)
        .map_err(|error| AppError::Message(format!("amp threads export: {error}")))?;
    if thread.get("id").and_then(Value::as_str) != Some(id) {
        return Err(AppError::Message(
            "amp threads export returned another thread".into(),
        ));
    }
    let Some(parsed) = parse_thread(&thread, now_ms) else {
        return Ok(result);
    };
    let key = format!("{CLOUD_CURSOR_PREFIX}{id}");
    let mut conn = lock_conn!(db.conn);
    let tx = conn.transaction()?;
    insert_entries(&tx, &parsed.entries, &mut result)?;
    if !parsed.incomplete {
        tx.execute(
            "INSERT OR REPLACE INTO session_log_sync (file_path, last_modified, last_line_offset, last_synced_at, parser_state)
             VALUES (?1, 0, 0, strftime('%s','now'), ?2)",
            rusqlite::params![key, updated],
        )?;
    }
    tx.commit()?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::session_usage::load_sync_cursors;
    use std::cell::RefCell;
    use std::collections::HashMap;

    const NOW: i64 = 1_800_000_000_000;

    fn thread(id: &str, messages: Value) -> Value {
        serde_json::json!({ "id": id, "messages": messages })
    }

    fn assistant(message_id: i64, timestamp: &str, input: u64, output: u64) -> Value {
        serde_json::json!({
            "role": "assistant", "messageId": message_id, "state": {"type": "complete"},
            "usage": {
                "model": "claude-opus-4-6", "timestamp": timestamp,
                "inputTokens": input, "outputTokens": output,
                "cacheReadInputTokens": 7, "cacheCreationInputTokens": 3,
                "totalInputTokens": input + 10, "credits": 12
            }
        })
    }

    fn rows(db: &Database) -> Vec<(String, String, i64, i64, i64, i64, i64)> {
        let conn = db.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT request_id, session_id, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, created_at FROM proxy_request_logs WHERE app_type = 'amp' ORDER BY request_id")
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
    fn parse_thread_reads_complete_assistant_usage() {
        let value = thread(
            "T-abc-1",
            serde_json::json!([
                {"role": "user", "meta": {"sentAt": 1_790_000_000_000_i64}},
                assistant(1, "2026-03-05T12:59:37.245Z", 10, 223),
                {"role": "assistant", "messageId": 2, "state": {"type": "streaming"},
                 "usage": {"model": "m", "inputTokens": 1, "outputTokens": 1}},
                {"role": "assistant", "messageId": 3, "state": {"type": "complete"},
                 "usage": {"model": "m", "inputTokens": 0, "outputTokens": 0}}
            ]),
        );
        let parsed = parse_thread(&value, NOW).unwrap();
        assert!(parsed.incomplete);
        assert_eq!(parsed.entries.len(), 1);
        let entry = &parsed.entries[0];
        assert_eq!(entry.request_id, "amp:T-abc-1:1");
        assert_eq!(entry.model, "claude-opus-4-6");
        assert_eq!(
            (
                entry.usage.input_tokens,
                entry.usage.output_tokens,
                entry.usage.cache_read_tokens,
                entry.usage.cache_creation_tokens
            ),
            (10, 223, 7, 3)
        );
    }

    #[test]
    fn parse_thread_falls_back_to_user_sent_time_and_skips_fresh_messages() {
        let mut message = assistant(1, "", 5, 5);
        message["usage"]
            .as_object_mut()
            .unwrap()
            .remove("timestamp");
        let value = thread(
            "T-x",
            serde_json::json!([
                {"role": "user", "meta": {"sentAt": 1_790_000_000_000_i64}},
                message,
                assistant(2, "2027-01-15T08:00:00Z", 5, 5)
            ]),
        );
        let parsed = parse_thread(&value, NOW).unwrap();
        assert_eq!(parsed.entries.len(), 1);
        assert_eq!(parsed.entries[0].created_ms, 1_790_000_000_000);
        // 第二条的时间离 NOW 不到两分钟，还在稳定期。
        assert!(parsed.incomplete);
        assert!(parse_thread(&thread("not-a-thread", serde_json::json!([])), NOW).is_none());
    }

    #[test]
    fn local_threads_import_once_and_wait_for_incomplete_messages() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("T-local.json");
        fs::write(
            &path,
            thread(
                "T-local",
                serde_json::json!([assistant(1, "2026-03-05T12:59:37Z", 10, 20)]),
            )
            .to_string(),
        )
        .unwrap();
        let db = Database::memory().unwrap();
        let sync = |db: &Database| {
            sync_local_threads(db, dir.path(), &load_sync_cursors(db).unwrap(), NOW).unwrap()
        };
        assert_eq!(sync(&db).imported, 1);
        assert_eq!(sync(&db).imported, 0);
        assert_eq!(rows(&db).len(), 1);
        assert_eq!(rows(&db)[0].6, 1_772_715_577);
    }

    struct FakeAmp {
        list: String,
        exports: HashMap<String, String>,
        calls: RefCell<Vec<String>>,
    }

    impl ThreadSource for FakeAmp {
        fn run(&self, args: &[&str]) -> Result<Vec<u8>, String> {
            self.calls.borrow_mut().push(args.join(" "));
            match args {
                ["threads", "list", ..] => Ok(self.list.clone().into_bytes()),
                ["threads", "export", id] => self
                    .exports
                    .get(*id)
                    .cloned()
                    .map(String::into_bytes)
                    .ok_or_else(|| "missing".to_string()),
                _ => Err("unexpected".into()),
            }
        }
    }

    #[test]
    fn cloud_threads_export_only_changed_threads() {
        let db = Database::memory().unwrap();
        let mut exports = HashMap::new();
        exports.insert(
            "T-a".to_string(),
            thread(
                "T-a",
                serde_json::json!([assistant(1, "2026-12-03T03:27:07Z", 0, 287)]),
            )
            .to_string(),
        );
        let amp = FakeAmp {
            list: r#"[{"id":"T-a","updated":"2026-12-03T03:30:00Z","title":"x"}]"#.into(),
            exports,
            calls: RefCell::new(Vec::new()),
        };
        let first = sync_cloud_threads(&db, &amp, &load_sync_cursors(&db).unwrap(), NOW);
        assert_eq!(first.imported, 1);
        let second = sync_cloud_threads(&db, &amp, &load_sync_cursors(&db).unwrap(), NOW);
        assert_eq!(second.imported, 0);
        let exports = amp
            .calls
            .borrow()
            .iter()
            .filter(|call| call.starts_with("threads export"))
            .count();
        assert_eq!(exports, 1);
        assert_eq!(rows(&db)[0].1, "T-a");
    }
}
