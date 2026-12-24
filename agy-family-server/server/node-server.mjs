import { createServer } from "node:http";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/index.ts";

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const SQLITE_PATH = process.env.SQLITE_PATH || "/data/agy-family.db";
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MAX_BODY_BYTES = 5 * 1024 * 1024;

fs.mkdirSync(path.dirname(SQLITE_PATH), { recursive: true });
const db = new DatabaseSync(SQLITE_PATH);
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA synchronous = NORMAL;");
db.exec("PRAGMA busy_timeout = 5000;");

function tableExists(database, name) {
  const row = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
  return row !== undefined;
}

function hasColumn(database, table, column) {
  if (!tableExists(database, table)) return false;
  return database
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .some((row) => row.name === column);
}

function migrateSqliteSchema(database) {
  if (tableExists(database, "usage_slices") && !hasColumn(database, "usage_slices", "device_id")) {
    database.exec("ALTER TABLE usage_slices ADD COLUMN device_id TEXT NOT NULL DEFAULT 'default';");
    database.exec("ALTER TABLE usage_slices ADD COLUMN device_name TEXT NOT NULL DEFAULT '';");
  }
  if (tableExists(database, "quota_snapshots") && !hasColumn(database, "quota_snapshots", "device_id")) {
    database.exec("ALTER TABLE quota_snapshots ADD COLUMN device_id TEXT NOT NULL DEFAULT 'default';");
    database.exec("ALTER TABLE quota_snapshots ADD COLUMN device_name TEXT NOT NULL DEFAULT '';");
  }
  if (tableExists(database, "usage_hourly") && !hasColumn(database, "usage_hourly", "device_id")) {
    database.exec("BEGIN IMMEDIATE");
    try {
      database.exec(`CREATE TABLE usage_hourly_v2 (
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
        updated_at INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (member_id, account_key, device_id, bucket_start)
      );`);
      database.exec(`INSERT INTO usage_hourly_v2 (
        member_id, member_name, account_key, device_id, device_name, bucket_start,
        request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
        total_cost_usd, session_count, models_json, updated_at
      )
      SELECT member_id, member_name, account_key, 'default', '', bucket_start,
        request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
        total_cost_usd, session_count, models_json, updated_at
      FROM usage_hourly;`);
      database.exec("DROP TABLE usage_hourly;");
      database.exec("ALTER TABLE usage_hourly_v2 RENAME TO usage_hourly;");
      database.exec("COMMIT");
    } catch (error) {
      try {
        database.exec("ROLLBACK");
      } catch {}
      throw error;
    }
  }
  if (tableExists(database, "usage_hourly") && !hasColumn(database, "usage_hourly", "bucket_usage_json")) {
    database.exec("ALTER TABLE usage_hourly ADD COLUMN bucket_usage_json TEXT NOT NULL DEFAULT '{}';");
  }
  // Sessions are split per quota pool / reset cycle, so slice_part joins the primary key.
  // Existing rows keep slice_part = '' (legacy, one row per session and day).
  if (tableExists(database, "usage_slices") && !hasColumn(database, "usage_slices", "slice_part")) {
    database.exec("BEGIN IMMEDIATE");
    try {
      database.exec(`CREATE TABLE usage_slices_v2 (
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
      );`);
      database.exec(`INSERT INTO usage_slices_v2 (
        member_id, member_name, account_key, device_id, device_name, date_utc, session_id, slice_part,
        model, request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
        total_cost_usd, quota_delta_5h_pct, quota_delta_weekly_pct, quota_deltas_json,
        first_seen_at, last_seen_at, updated_at
      )
      SELECT member_id, member_name, account_key, device_id, device_name, date_utc, session_id, '',
        model, request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
        total_cost_usd, quota_delta_5h_pct, quota_delta_weekly_pct, quota_deltas_json,
        first_seen_at, last_seen_at, updated_at
      FROM usage_slices;`);
      database.exec("DROP TABLE usage_slices;");
      database.exec("ALTER TABLE usage_slices_v2 RENAME TO usage_slices;");
      database.exec("COMMIT");
    } catch (error) {
      try {
        database.exec("ROLLBACK");
      } catch {}
      throw error;
    }
  }
}

migrateSqliteSchema(db);
db.exec(fs.readFileSync(path.join(ROOT, "schema.sql"), "utf8"));

function backfillUsageSources(database) {
  const keys = database.prepare(`SELECT member_id, date_utc, session_id FROM usage_slices
    UNION
    SELECT member_id, date_utc, session_id FROM usage_calls`).all();
  const counts = database.prepare(`SELECT
    (SELECT COUNT(*) FROM usage_calls WHERE member_id = ? AND date_utc = ? AND session_id = ?) AS calls_count,
    COALESCE((SELECT SUM(request_count) FROM usage_slices WHERE member_id = ? AND date_utc = ? AND session_id = ? AND slice_part != ''), 0) AS split_count,
    COALESCE((SELECT SUM(request_count) FROM usage_slices WHERE member_id = ? AND date_utc = ? AND session_id = ? AND slice_part = ''), 0) AS legacy_count`);
  const write = database.prepare(`INSERT INTO usage_sources (member_id, date_utc, session_id, source)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(member_id, date_utc, session_id) DO NOTHING`);
  for (const key of keys) {
    const args = [key.member_id, key.date_utc, key.session_id];
    const row = counts.get(...args, ...args, ...args);
    const calls = Number(row.calls_count || 0);
    const split = Number(row.split_count || 0);
    const legacy = Number(row.legacy_count || 0);
    if (!calls && !split && !legacy) continue;
    const source = calls >= split && calls >= legacy ? "calls" : split >= legacy ? "split" : "legacy";
    write.run(key.member_id, key.date_utc, key.session_id, source);
  }
}

backfillUsageSources(db);

// Members that only ever reported through legacy clients have no devices row, so without
// seeding they would be invisible exactly while they are offline. Their last report time is
// the best available approximation of when the device was last seen.
function seedDefaultDevices(database) {
  database.exec(`INSERT INTO devices (member_id, device_id, member_name, device_name, os, client_version, problem, seen_at)
    SELECT activity.member_id, 'default', activity.member_name, '', '', '', '', activity.seen_at
    FROM (
      SELECT member_id, MAX(member_name) AS member_name, MAX(seen_at) AS seen_at
      FROM (
        SELECT member_id, member_name, MAX(captured_at) AS seen_at FROM quota_snapshots GROUP BY member_id
        UNION ALL
        SELECT member_id, member_name, MAX(updated_at) AS seen_at FROM usage_slices GROUP BY member_id
        UNION ALL
        SELECT member_id, member_name, MAX(updated_at) AS seen_at FROM usage_hourly GROUP BY member_id
      )
      GROUP BY member_id
    ) activity
    WHERE NOT EXISTS (SELECT 1 FROM devices d WHERE d.member_id = activity.member_id)
    ON CONFLICT(member_id, device_id) DO NOTHING;`);
}

seedDefaultDevices(db);

function normalizeParam(value) {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

function createSqliteAdapter(database) {
  return {
    prepare(query) {
      let params = [];
      const statement = {
        bind(...values) {
          params = values.map(normalizeParam);
          return statement;
        },
        async first() {
          const row = database.prepare(query).get(...params);
          return row === undefined ? null : { ...row };
        },
        async all() {
          const rows = database.prepare(query).all(...params);
          return { results: rows.map((row) => ({ ...row })) };
        },
        async run() {
          return database.prepare(query).run(...params);
        },
      };
      return statement;
    },
    async batch(statements) {
      database.exec("BEGIN IMMEDIATE");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        database.exec("COMMIT");
        return results;
      } catch (error) {
        try {
          database.exec("ROLLBACK");
        } catch {}
        throw error;
      }
    },
  };
}

const env = {
  DB: createSqliteAdapter(db),
  FAMILY_API_KEY: process.env.FAMILY_API_KEY || "",
  FAMILY_NAME: process.env.FAMILY_NAME || "",
  PROXY_SECRET: process.env.PROXY_SECRET || "",
};

function writeWebResponse(webResponse, response) {
  response.writeHead(webResponse.status, Object.fromEntries(webResponse.headers.entries()));
  return webResponse.arrayBuffer().then((body) => {
    response.end(Buffer.from(body));
  });
}

const server = createServer(async (request, response) => {
  try {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        break;
      }
      chunks.push(chunk);
    }
    if (tooLarge) {
      response.writeHead(413, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "request_too_large" }));
      return;
    }
    const host = request.headers.host || `${HOST}:${PORT}`;
    const url = new URL(request.url || "/", `http://${host}`);
    const method = request.method || "GET";
    const body = method === "GET" || method === "HEAD" ? undefined : Buffer.concat(chunks);
    const webRequest = new Request(url, {
      method,
      headers: request.headers,
      body,
    });
    const webResponse = await worker.fetch(webRequest, env);
    await writeWebResponse(webResponse, response);
  } catch (error) {
    console.error("node server request failed", error);
    if (!response.headersSent) response.writeHead(500, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "internal_error" }));
  }
});

function shutdown(signal) {
  console.log(`received ${signal}, shutting down`);
  server.close(() => {
    try {
      db.close();
    } finally {
      process.exit(0);
    }
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

server.listen(PORT, HOST, () => {
  console.log(`agy-family-server listening on http://${HOST}:${PORT}`);
});
