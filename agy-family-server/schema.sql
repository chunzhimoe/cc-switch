CREATE TABLE IF NOT EXISTS usage_slices (
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  account_key TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT 'default',
  device_name TEXT NOT NULL DEFAULT '',
  date_utc TEXT NOT NULL,
  session_id TEXT NOT NULL,
  slice_part TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT 'unknown',
  request_count INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  quota_delta_5h_pct REAL NOT NULL DEFAULT 0,
  quota_delta_weekly_pct REAL NOT NULL DEFAULT 0,
  quota_deltas_json TEXT NOT NULL DEFAULT '{}',
  first_seen_at INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, account_key, date_utc, session_id, slice_part)
);
CREATE INDEX IF NOT EXISTS idx_usage_slices_account_date ON usage_slices(account_key, date_utc);
CREATE INDEX IF NOT EXISTS idx_usage_slices_member ON usage_slices(account_key, member_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_slices_member_session ON usage_slices(member_id, date_utc, session_id);

CREATE TABLE IF NOT EXISTS quota_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_key TEXT NOT NULL,
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT 'default',
  device_name TEXT NOT NULL DEFAULT '',
  tiers_json TEXT NOT NULL,
  min_remaining_pct REAL,
  captured_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quota_snapshots_account_time ON quota_snapshots(account_key, captured_at DESC);

CREATE TABLE IF NOT EXISTS usage_hourly (
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  account_key TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT 'default',
  device_name TEXT NOT NULL DEFAULT '',
  bucket_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  session_count INTEGER NOT NULL DEFAULT 0,
  models_json TEXT NOT NULL DEFAULT '[]',
  bucket_usage_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, account_key, device_id, bucket_start)
);
CREATE INDEX IF NOT EXISTS idx_usage_hourly_account_bucket ON usage_hourly(account_key, bucket_start);
CREATE INDEX IF NOT EXISTS idx_usage_slices_last_seen ON usage_slices(last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_quota_snapshots_time ON quota_snapshots(captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_usage_hourly_bucket ON usage_hourly(bucket_start);

CREATE TABLE IF NOT EXISTS member_merges (
  source_member_id TEXT PRIMARY KEY,
  target_member_id TEXT NOT NULL,
  target_member_name TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS usage_calls (
  member_id TEXT NOT NULL,
  call_id TEXT NOT NULL,
  member_name TEXT NOT NULL DEFAULT '',
  account_key TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT 'default',
  device_name TEXT NOT NULL DEFAULT '',
  ts INTEGER NOT NULL,
  date_utc TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT 'unknown',
  pool TEXT NOT NULL DEFAULT 'unknown',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, call_id)
);
CREATE INDEX IF NOT EXISTS idx_usage_calls_ts ON usage_calls(ts);
CREATE INDEX IF NOT EXISTS idx_usage_calls_account_ts ON usage_calls(account_key, ts);
CREATE INDEX IF NOT EXISTS idx_usage_calls_member_session ON usage_calls(member_id, date_utc, session_id);

CREATE TABLE IF NOT EXISTS usage_sources (
  member_id TEXT NOT NULL,
  date_utc TEXT NOT NULL,
  session_id TEXT NOT NULL,
  source TEXT NOT NULL,
  PRIMARY KEY (member_id, date_utc, session_id)
);

CREATE TABLE IF NOT EXISTS devices (
  member_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  member_name TEXT NOT NULL DEFAULT '',
  device_name TEXT NOT NULL DEFAULT '',
  os TEXT NOT NULL DEFAULT '',
  client_version TEXT NOT NULL DEFAULT '',
  problem TEXT NOT NULL DEFAULT '',
  seen_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, device_id)
);

CREATE TABLE IF NOT EXISTS account_assignments (
  member_id TEXT PRIMARY KEY,
  account_key TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
