//! Timeline of the Google login active on this device, used to attribute agy calls by time.
//!
//! Stored in the device-local `agy_signin_timeline` table (rowid order = insertion order).
//! It must not travel through WebDAV/S3 sync — another device's login history would corrupt
//! this device's attribution — so backup.rs keeps it in both SYNC_SKIP_TABLES and
//! SYNC_PRESERVE_TABLES, and the sync_protocol whitelist never auto-syncs it.

use crate::database::{lock_conn, Database};
use crate::error::AppError;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

const MAX_ENTRIES: i64 = 200;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SigninTimelineEntry {
    pub from: i64,
    pub last_seen: i64,
    pub account: Option<String>,
}

pub fn load(db: &Database) -> Result<Vec<SigninTimelineEntry>, AppError> {
    let conn = lock_conn!(db.conn);
    let mut stmt = conn
        .prepare("SELECT started_at, last_seen, account FROM agy_signin_timeline ORDER BY rowid")?;
    let rows = stmt.query_map([], |row| {
        Ok(SigninTimelineEntry {
            from: row.get(0)?,
            last_seen: row.get(1)?,
            account: row.get(2)?,
        })
    })?;
    let mut entries = Vec::new();
    for row in rows {
        entries.push(row?);
    }
    Ok(entries)
}

fn insert_and_trim(conn: &Connection, now: i64, account: &Option<String>) -> Result<(), AppError> {
    conn.execute(
        "INSERT INTO agy_signin_timeline (started_at, last_seen, account) VALUES (?1, ?1, ?2)",
        params![now, account],
    )?;
    conn.execute(
        "DELETE FROM agy_signin_timeline WHERE rowid NOT IN (
            SELECT rowid FROM agy_signin_timeline ORDER BY rowid DESC LIMIT ?1
        )",
        params![MAX_ENTRIES],
    )?;
    Ok(())
}

/// Observe the currently resolved account. Repeats extend the last entry, but those
/// extension writes are coalesced to at most one per minute. All writes happen in one
/// transaction under the single connection lock.
pub fn observe(db: &Database, now: i64, account: Option<String>) -> Result<(), AppError> {
    let conn = lock_conn!(db.conn);
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| AppError::Database(e.to_string()))?;
    let last: Option<(i64, i64, Option<String>)> = tx
        .query_row(
            "SELECT rowid, last_seen, account FROM agy_signin_timeline ORDER BY rowid DESC LIMIT 1",
            [],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?;
    match last {
        Some((rowid, last_seen, last_account)) if last_account == account => {
            if now.saturating_sub(last_seen) >= 60 {
                tx.execute(
                    "UPDATE agy_signin_timeline SET last_seen = ?1 WHERE rowid = ?2",
                    params![now, rowid],
                )?;
            }
        }
        _ => insert_and_trim(&tx, now, &account)?,
    }
    tx.commit().map_err(|e| AppError::Database(e.to_string()))?;
    Ok(())
}

pub fn account_at_entries(entries: &[SigninTimelineEntry], ts: i64) -> Option<&str> {
    if entries.is_empty() {
        return None;
    }
    if ts < entries[0].from {
        return entries[0].account.as_deref();
    }
    for (index, entry) in entries.iter().enumerate() {
        if (entry.from..=entry.last_seen).contains(&ts) {
            return entry.account.as_deref();
        }
        if let Some(next) = entries.get(index + 1) {
            if ts > entry.last_seen && ts < next.from {
                return next.account.as_deref();
            }
        }
    }
    entries.last()?.account.as_deref()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(from: i64, last_seen: i64, account: Option<&str>) -> SigninTimelineEntry {
        SigninTimelineEntry {
            from,
            last_seen,
            account: account.map(str::to_string),
        }
    }

    #[test]
    fn account_at_covers_inside_gaps_and_edges() {
        let entries = vec![
            entry(100, 120, Some("a")),
            entry(200, 230, Some("b")),
            entry(300, 310, None),
        ];
        assert_eq!(account_at_entries(&entries, 99), Some("a"));
        assert_eq!(account_at_entries(&entries, 100), Some("a"));
        assert_eq!(account_at_entries(&entries, 120), Some("a"));
        assert_eq!(account_at_entries(&entries, 150), Some("b"));
        assert_eq!(account_at_entries(&entries, 230), Some("b"));
        assert_eq!(account_at_entries(&entries, 250), None);
        assert_eq!(account_at_entries(&entries, 400), None);
        assert_eq!(account_at_entries(&[], 100), None);
    }

    #[test]
    fn observe_coalesces_repeat_writes_under_one_minute() {
        let db = Database::memory().unwrap();
        observe(&db, 1000, Some("a".into())).unwrap();
        observe(&db, 1030, Some("a".into())).unwrap();
        let entries = load(&db).unwrap();
        assert_eq!(entries, vec![entry(1000, 1000, Some("a"))]);
        observe(&db, 1060, Some("a".into())).unwrap();
        let entries = load(&db).unwrap();
        assert_eq!(entries, vec![entry(1000, 1060, Some("a"))]);
    }

    #[test]
    fn observe_starts_a_new_entry_on_account_change() {
        let db = Database::memory().unwrap();
        observe(&db, 1000, Some("a".into())).unwrap();
        observe(&db, 1010, Some("b".into())).unwrap();
        observe(&db, 1020, None).unwrap();
        let entries = load(&db).unwrap();
        assert_eq!(
            entries,
            vec![
                entry(1000, 1000, Some("a")),
                entry(1010, 1010, Some("b")),
                entry(1020, 1020, None),
            ]
        );
    }

    #[test]
    fn observe_trims_to_two_hundred_entries() {
        let db = Database::memory().unwrap();
        for i in 0..205 {
            let account = if i % 2 == 0 { "a" } else { "b" };
            observe(&db, 1000 + i * 120, Some(account.into())).unwrap();
        }
        let entries = load(&db).unwrap();
        assert_eq!(entries.len(), 200);
        assert_eq!(entries.first().unwrap().from, 1000 + 5 * 120);
        assert_eq!(entries.last().unwrap().account.as_deref(), Some("a"));
    }
}
