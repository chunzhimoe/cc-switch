// End-to-end: quota pools are recorded separately, pools roll over (zero out) on their reset
// time without a fresh snapshot, legacy databases migrate, and the dashboard script is valid.
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const dbPath = path.join(os.tmpdir(), "agy-family-test-pool-split.db");
const port = 18790;
const base = `http://127.0.0.1:${port}`;
for (const suffix of ["", "-wal", "-shm"]) {
  try { fs.unlinkSync(dbPath + suffix); } catch {}
}

function assert(condition, message, extra) {
  if (!condition) throw new Error(message + (extra !== undefined ? " " + JSON.stringify(extra) : ""));
}
function closeEnough(actual, expected) {
  return Math.abs(Number(actual) - expected) < 0.000001;
}
function iso(unixSeconds) {
  return new Date(unixSeconds * 1000).toISOString();
}
function dateUtc(unixSeconds) {
  return iso(unixSeconds).slice(0, 10);
}

const now = Math.floor(Date.now() / 1000);
const day = 86400;
// Gemini cycle still running (started 2 days ago); Claude/GPT reset passed an hour ago and the
// snapshot was taken before that reset, so its 40% belongs to the finished cycle.
const geminiReset = now + 5 * day;
const geminiStart = geminiReset - 7 * day;
const claudeReset = now - 3600;
const staleTiers = [
  { name: "agy_gemini_weekly", utilization: 10, remainingPct: 90, resetsAt: iso(geminiReset) },
  { name: "agy_third_party_weekly", utilization: 40, remainingPct: 60, resetsAt: iso(claudeReset) },
];

// --- Legacy database: the pre-change schema (no slice_part, no bucket_usage_json). ---
const legacy = new DatabaseSync(dbPath);
legacy.exec(`CREATE TABLE usage_slices (
  member_id TEXT NOT NULL, member_name TEXT NOT NULL, account_key TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT 'default', device_name TEXT NOT NULL DEFAULT '',
  date_utc TEXT NOT NULL, session_id TEXT NOT NULL, model TEXT NOT NULL DEFAULT 'unknown',
  request_count INTEGER NOT NULL DEFAULT 0, input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0, total_cost_usd REAL NOT NULL DEFAULT 0,
  quota_delta_5h_pct REAL NOT NULL DEFAULT 0, quota_delta_weekly_pct REAL NOT NULL DEFAULT 0,
  quota_deltas_json TEXT NOT NULL DEFAULT '{}', first_seen_at INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, account_key, date_utc, session_id)
);
CREATE TABLE quota_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT, account_key TEXT NOT NULL, member_id TEXT NOT NULL,
  member_name TEXT NOT NULL, device_id TEXT NOT NULL DEFAULT 'default', device_name TEXT NOT NULL DEFAULT '',
  tiers_json TEXT NOT NULL, min_remaining_pct REAL, captured_at INTEGER NOT NULL
);
CREATE TABLE usage_hourly (
  member_id TEXT NOT NULL, member_name TEXT NOT NULL, account_key TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT 'default', device_name TEXT NOT NULL DEFAULT '',
  bucket_start INTEGER NOT NULL, request_count INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0, session_count INTEGER NOT NULL DEFAULT 0,
  models_json TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, account_key, device_id, bucket_start)
);`);
const legacySlice = legacy.prepare(`INSERT INTO usage_slices (
  member_id, member_name, account_key, date_utc, session_id, model, request_count, input_tokens,
  output_tokens, total_cost_usd, quota_deltas_json, first_seen_at, last_seen_at, updated_at
) VALUES (?, ?, 'acct@x', ?, ?, ?, 1, 100, 50, ?, ?, ?, ?, ?)`);
// Old client: mixed session reported as one row whose MAX(model) was Gemini.
legacySlice.run("a", "Member A", dateUtc(now - 600), "mix", "gemini-3.8-flash", 4, "{}", now - 900, now - 600, now - 600);
// Old client: session that stays legacy (no newer report replaces it).
legacySlice.run("b", "Member B", dateUtc(now - 1800), "b-legacy-gemini", "gemini-3.8-flash", 1, '{"agy_gemini_weekly":1.5}', now - 1900, now - 1800, now - 1800);
// Claude usage from the finished Claude cycle (before the reset an hour ago).
legacySlice.run("a", "Member A", dateUtc(now - 7200), "a-old-claude", "claude-opus-4.6", 5, "{}", now - 7300, now - 7200, now - 7200);
legacy.prepare(`INSERT INTO quota_snapshots (account_key, member_id, member_name, tiers_json, min_remaining_pct, captured_at)
VALUES ('acct@x', 'a', 'Member A', ?, 60, ?)`).run(JSON.stringify(staleTiers), now - 3 * day);
legacy.prepare(`INSERT INTO usage_hourly (member_id, member_name, account_key, bucket_start, request_count, total_cost_usd, session_count, models_json)
VALUES ('b', 'Member B', 'acct@x', ?, 1, 1, 1, '["gemini-3.8-flash"]')`).run(Math.floor((now - 1800) / 3600) * 3600);
legacy.close();

const server = spawn(process.execPath, ["server/node-server.mjs"], {
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", SQLITE_PATH: dbPath, FAMILY_API_KEY: "test-key", PROXY_SECRET: "test-proxy-secret" },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (chunk) => { serverLog += chunk; });
server.stderr.on("data", (chunk) => { serverLog += chunk; });

async function waitForServer() {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(base + "/api/health");
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("server did not start: " + serverLog);
}
function headers() {
  return { "x-proxy-secret": "test-proxy-secret", "authorization": "Bearer test-key", "content-type": "application/json" };
}
async function api(apiPath, options = {}) {
  const response = await fetch(base + apiPath, { method: options.method || "GET", headers: headers(), body: options.body ? JSON.stringify(options.body) : undefined });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: response.status, data };
}
function slice(sessionId, slicePart, model, cost, lastSeenAt, quotaDeltas = {}) {
  return {
    dateUtc: dateUtc(lastSeenAt), sessionId, slicePart, model,
    requestCount: 1, inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0,
    totalCostUsd: cost, quotaDeltas, firstSeenAt: lastSeenAt - 60, lastSeenAt,
  };
}
function member(summary, id) {
  return (summary.members || []).find((entry) => entry.memberId === id);
}
function tier(entry, name) {
  return (entry?.weeklyQuotaTiers || []).find((item) => item.tierName === name);
}

try {
  await waitForServer();

  // Migration kept every legacy row and added the new columns.
  const check = new DatabaseSync(dbPath);
  const columns = check.prepare("PRAGMA table_info(usage_slices)").all().map((row) => row.name);
  assert(columns.includes("slice_part"), "usage_slices was not migrated", columns);
  const hourlyColumns = check.prepare("PRAGMA table_info(usage_hourly)").all().map((row) => row.name);
  assert(hourlyColumns.includes("bucket_usage_json"), "usage_hourly was not migrated", hourlyColumns);
  assert(check.prepare("SELECT COUNT(*) AS n FROM usage_slices").get().n === 3, "legacy rows lost in migration");
  check.close();

  // --- Before any new report: the Claude reset already passed, so its pool reads 0%. ---
  let result = await api("/api/summary?range=current_week");
  assert(result.status === 200, "summary failed", result.data);
  let summary = result.data;
  const claudeLatest = summary.latestQuota.tiers.find((entry) => entry.name === "agy_third_party_weekly");
  assert(closeEnough(claudeLatest.utilization, 0) && claudeLatest.resetsAt === null, "passed reset should zero the Claude pool", claudeLatest);
  assert(summary.latestQuota.rolledOverTiers.includes("agy_third_party_weekly"), "rolled-over tier not flagged", summary.latestQuota);
  const claudeCycle = summary.ultraOverview.cycleTiers.find((entry) => entry.tierName === "agy_third_party_weekly");
  assert(claudeCycle.rolledOver && closeEnough(claudeCycle.accountUsedPct, 0), "cycle overview not rolled over", claudeCycle);
  const claudeWindow = summary.poolWindows.find((entry) => entry.pool === "third_party");
  assert(claudeWindow.windowStart === claudeReset && claudeWindow.rolledOver, "Claude cycle should restart at its reset", claudeWindow);
  assert(closeEnough(summary.familyTotalByPool.third_party.totalCostUsd, 0), "finished Claude cycle usage leaked into the new cycle", summary.familyTotalByPool);
  // Legacy mixed row is guessed as Gemini (old clients could not split it).
  assert(closeEnough(summary.familyTotalByPool.gemini.totalCostUsd, 5), "legacy Gemini rows mismatch", summary.familyTotalByPool);
  assert(summary.windowStart === geminiStart, "current_week should follow the Gemini cycle", summary);
  const aClaudeTier = tier(member(summary, "a"), "agy_third_party_weekly");
  assert(aClaudeTier && closeEnough(aClaudeTier.memberUsedPct, 0), "member Claude quota should be cleared after reset", aClaudeTier);

  // --- New client report: the mixed session is split per pool and replaces the legacy row. ---
  const freshTiers = [
    { name: "agy_gemini_weekly", utilization: 12, remainingPct: 88, resetsAt: iso(geminiReset) },
    { name: "agy_third_party_weekly", utilization: 0, remainingPct: 100, resetsAt: null },
  ];
  const hour = Math.floor((now - 600) / 3600) * 3600;
  result = await api("/api/report", {
    method: "POST",
    body: {
      memberId: "a", memberName: "Member A", accountKey: "acct@x",
      slices: [
        slice("mix", "gemini", "Gemini 3.8 Flash", 1, now - 600, { agy_gemini_weekly: 2 }),
        slice("mix", "third_party", "Claude Opus 4.6 (Thinking)", 3, now - 300, { agy_third_party_weekly: 1, agy_gemini_weekly: 9 }),
        slice("a-old-claude", "third_party", "claude-opus-4.6", 5, now - 7200),
      ],
      hourlyBuckets: [{
        bucketStart: hour, requestCount: 2, inputTokens: 200, outputTokens: 100, totalCostUsd: 4, sessionCount: 1,
        models: ["Claude Opus 4.6 (Thinking)", "Gemini 3.8 Flash"],
        bucketUsage: { gemini: { requestCount: 1, totalTokens: 150, totalCostUsd: 1 }, third_party: { requestCount: 1, totalTokens: 150, totalCostUsd: 3 } },
      }],
      quotaSnapshot: { tiers: freshTiers },
    },
  });
  assert(result.status === 200, "report failed", result.data);
  const db = new DatabaseSync(dbPath);
  const legacyMix = db.prepare("SELECT COUNT(*) AS n FROM usage_slices WHERE session_id = 'mix' AND slice_part = ''").get().n;
  assert(legacyMix === 1, "legacy mixed row should be retained while source selection excludes it");
  const parts = db.prepare("SELECT slice_part FROM usage_slices WHERE session_id = 'mix' ORDER BY slice_part").all().map((row) => row.slice_part);
  assert(JSON.stringify(parts) === '["","gemini","third_party"]', "legacy and per-pool rows missing", parts);
  db.close();

  result = await api("/api/summary?range=current_week&memberId=a");
  summary = result.data;
  const pools = summary.familyTotalByPool;
  assert(closeEnough(pools.gemini.totalCostUsd, 2), "Gemini pool should only hold Gemini usage", pools);
  assert(closeEnough(pools.third_party.totalCostUsd, 3), "Claude pool should only hold this cycle's Claude usage", pools);
  assert(closeEnough(summary.familyTotal.totalCostUsd, 5), "family total mismatch", summary.familyTotal);
  const a = member(summary, "a");
  assert(closeEnough(a.poolUsage.gemini.totalCostUsd, 1) && closeEnough(a.poolUsage.third_party.totalCostUsd, 3), "member A pool split mismatch", a.poolUsage);
  // The Gemini delta wrongly attached to the Claude part is not counted toward Gemini.
  assert(closeEnough(a.poolUsage.gemini.quotaDeltaWeeklyPct, 2), "Gemini weekly delta mismatch", a.poolUsage.gemini);
  assert(closeEnough(a.poolUsage.third_party.quotaDeltaWeeklyPct, 1), "Claude weekly delta mismatch", a.poolUsage.third_party);
  const aGemini = tier(a, "agy_gemini_weekly");
  assert(closeEnough(aGemini.memberSharePct, 50), "Gemini share should only use Gemini costs", aGemini);
  const b = member(summary, "b");
  assert(closeEnough(tier(b, "agy_gemini_weekly").memberSharePct, 50), "member B Gemini share mismatch", b);
  const mixSessions = summary.sessions.filter((entry) => entry.sessionId === "mix");
  assert(mixSessions.length === 2 && new Set(mixSessions.map((entry) => entry.pool)).size === 2, "mixed session should list one row per pool", mixSessions);
  assert(!summary.sessions.some((entry) => entry.sessionId === "a-old-claude"), "finished-cycle session listed in current cycle", summary.sessions);
  assert(summary.myUsage && summary.myUsage.memberId === "a", "myUsage missing", summary.myUsage);

  // Hourly ranges use the declared per-pool split; legacy single-pool hours are attributed by model.
  result = await api("/api/summary?range=1h");
  const hourly = result.data.familyTotalByPool;
  assert(closeEnough(hourly.third_party.totalCostUsd, 3), "hourly Claude split mismatch", hourly);
  assert(closeEnough(hourly.gemini.totalCostUsd, 2), "hourly Gemini split mismatch", hourly);

  // All-time view keeps the finished-cycle Claude session but no double-counted legacy row.
  result = await api("/api/summary?range=all");
  assert(closeEnough(result.data.familyTotal.totalCostUsd, 10), "all-range total mismatch (legacy row double counted?)", result.data.familyTotal);

  // --- Scheduled clearing: both pools reset after the last snapshot, a report without a
  // snapshot prunes everything older than the resets. ---
  const db2 = new DatabaseSync(dbPath);
  db2.prepare(`INSERT INTO quota_snapshots (account_key, member_id, member_name, tiers_json, min_remaining_pct, captured_at)
  VALUES ('old@x', 'c', 'Member C', ?, 50, ?)`).run(JSON.stringify([
    { name: "agy_gemini_weekly", utilization: 50, remainingPct: 50, resetsAt: iso(now - 2 * 3600) },
    { name: "agy_third_party_weekly", utilization: 30, remainingPct: 70, resetsAt: iso(now - 3 * 3600) },
  ]), now - 2 * day);
  db2.prepare(`INSERT INTO usage_slices (member_id, member_name, account_key, date_utc, session_id, slice_part, model, total_cost_usd, first_seen_at, last_seen_at)
  VALUES ('c', 'Member C', 'old@x', ?, 'c-old', 'gemini', 'gemini-3.8-flash', 7, ?, ?)`).run(dateUtc(now - day), now - day, now - day);
  db2.close();
  result = await api("/api/summary?range=current_week&accountKey=old@x");
  assert(closeEnough(result.data.familyTotal.totalCostUsd, 0), "reset pools should read zero before any new report", result.data.familyTotal);
  assert(result.data.latestQuota.tiers.every((entry) => entry.utilization === 0), "all passed resets should read 0%", result.data.latestQuota);
  result = await api("/api/report", { method: "POST", body: { memberId: "c", memberName: "Member C", accountKey: "old@x", slices: [], hourlyBuckets: [] } });
  assert(result.status === 200, "snapshot-less report failed", result.data);
  const db3 = new DatabaseSync(dbPath);
  const remaining = db3.prepare("SELECT COUNT(*) AS n FROM usage_slices WHERE account_key = 'old@x'").get().n;
  db3.close();
  assert(remaining === 1, "finished-cycle usage should be retained at the reset", remaining);

  // --- Dashboard: script parses and every member gets a distinct color. ---
  const html = await (await fetch(base + "/", { headers: headers() })).text();
  const script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
  new vm.Script(script);
  const start = script.indexOf("var memberPalette");
  const end = script.indexOf("function memberDot");
  const colorContext = {};
  vm.runInNewContext(script.slice(start, end) + "; this.assign = assignMemberColors; this.color = memberColor;", colorContext);
  const ids = Array.from({ length: 16 }, (_, index) => "member-" + index);
  colorContext.assign({ members: ids.map((memberId) => ({ memberId })), timeline: [], sessions: [] });
  const colors = ids.map((id) => colorContext.color(id));
  assert(new Set(colors).size === ids.length, "member colors collide", colors);
  colorContext.assign({ members: ["noot", "ethan", "chunzhi"].map((memberId) => ({ memberId })), timeline: [], sessions: [] });
  assert(new Set(["noot", "ethan", "chunzhi"].map((id) => colorContext.color(id))).size === 3, "three-member colors collide");

  console.log("pool-split-e2e-passed", JSON.stringify({
    gemini: pools.gemini.totalCostUsd,
    thirdParty: pools.third_party.totalCostUsd,
    claudeRolledOver: claudeWindow.rolledOver,
    distinctColors: new Set(colors).size,
  }));
} catch (error) {
  console.error(serverLog);
  throw error;
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => server.once("exit", resolve));
  for (const suffix of ["", "-wal", "-shm"]) {
    try { fs.unlinkSync(dbPath + suffix); } catch {}
  }
}
