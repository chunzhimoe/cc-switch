// End-to-end: per-call ingestion is idempotent, source selection prevents double counting,
// assignments are reversible, old usage is retained, and plan-based untracked usage is exposed.
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dbPath = path.join(os.tmpdir(), "agy-family-test-calls.db");
const port = 18791;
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
function callId(index) {
  return Number(index).toString(16).padStart(64, "0");
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const now = Math.floor(Date.now() / 1000);
const day = 86400;

// Old-schema database with both a legacy row and a split row for one session. Startup must not
// delete either row; the source table decides that only one of them counts.
const legacy = new DatabaseSync(dbPath);
legacy.exec(`CREATE TABLE usage_slices (
  member_id TEXT NOT NULL, member_name TEXT NOT NULL, account_key TEXT NOT NULL,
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
  member_name TEXT NOT NULL, tiers_json TEXT NOT NULL, min_remaining_pct REAL, captured_at INTEGER NOT NULL
);
CREATE TABLE usage_hourly (
  member_id TEXT NOT NULL, member_name TEXT NOT NULL, account_key TEXT NOT NULL,
  bucket_start INTEGER NOT NULL, request_count INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0, session_count INTEGER NOT NULL DEFAULT 0,
  models_json TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, account_key, bucket_start)
);`);
function seedSlice(memberId, sessionId, slicePart, cost, requestCount = 1) {
  const columns = legacy.prepare("PRAGMA table_info(usage_slices)").all().map((row) => row.name);
  const hasPart = columns.includes("slice_part");
  const sql = hasPart
    ? `INSERT OR REPLACE INTO usage_slices (member_id, member_name, account_key, date_utc, session_id, slice_part, model, request_count, input_tokens, output_tokens, total_cost_usd, first_seen_at, last_seen_at, updated_at)
       VALUES (?, ?, 'acct@x', ?, ?, ?, 'gemini-3', ?, 100, 50, ?, ?, ?, ?)`
    : `INSERT OR REPLACE INTO usage_slices (member_id, member_name, account_key, date_utc, session_id, model, request_count, input_tokens, output_tokens, total_cost_usd, first_seen_at, last_seen_at, updated_at)
       VALUES (?, ?, 'acct@x', ?, ?, 'gemini-3', ?, 100, 50, ?, ?, ?, ?)`;
  const args = hasPart
    ? [memberId, memberId, dateUtc(now - 600), sessionId, slicePart, requestCount, cost, now - 700, now - 600, now - 600]
    : [memberId, memberId, dateUtc(now - 600), sessionId, requestCount, cost, now - 700, now - 600, now - 600];
  legacy.prepare(sql).run(...args);
}
seedSlice("olddup", "dup-session", "", 99);
legacy.close();
// The migrated table gains slice_part; insert the split row through a temporary migrated copy now.
const migratedSeed = new DatabaseSync(dbPath);
migratedSeed.exec(`ALTER TABLE usage_slices ADD COLUMN slice_part TEXT NOT NULL DEFAULT '';
CREATE TABLE usage_slices_new (
  member_id TEXT NOT NULL, member_name TEXT NOT NULL, account_key TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT 'default', device_name TEXT NOT NULL DEFAULT '',
  date_utc TEXT NOT NULL, session_id TEXT NOT NULL, slice_part TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT 'unknown', request_count INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  total_cost_usd REAL NOT NULL DEFAULT 0, quota_delta_5h_pct REAL NOT NULL DEFAULT 0,
  quota_delta_weekly_pct REAL NOT NULL DEFAULT 0, quota_deltas_json TEXT NOT NULL DEFAULT '{}',
  first_seen_at INTEGER NOT NULL DEFAULT 0, last_seen_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (member_id, account_key, date_utc, session_id, slice_part)
);
INSERT INTO usage_slices_new (member_id, member_name, account_key, date_utc, session_id, slice_part, model, request_count, input_tokens, output_tokens, total_cost_usd, first_seen_at, last_seen_at, updated_at)
SELECT member_id, member_name, account_key, date_utc, session_id, slice_part, model, request_count, input_tokens, output_tokens, total_cost_usd, first_seen_at, last_seen_at, updated_at FROM usage_slices;
DROP TABLE usage_slices;
ALTER TABLE usage_slices_new RENAME TO usage_slices;`);
migratedSeed.prepare(`INSERT INTO usage_slices (member_id, member_name, account_key, date_utc, session_id, slice_part, model, request_count, input_tokens, output_tokens, total_cost_usd, first_seen_at, last_seen_at, updated_at)
VALUES ('olddup', 'olddup', 'acct@x', ?, 'dup-session', 'gemini', 'gemini-3', 1, 100, 50, 2, ?, ?, ?)`)
  .run(dateUtc(now - 600), now - 700, now - 600, now - 600);
migratedSeed.close();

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
    await sleep(150);
  }
  throw new Error("server did not start: " + serverLog);
}
function headers() {
  return { "x-proxy-secret": "test-proxy-secret", authorization: "Bearer test-key", "content-type": "application/json" };
}
async function api(apiPath, options = {}) {
  const response = await fetch(base + apiPath, { method: options.method || "GET", headers: options.auth === false ? { "content-type": "application/json" } : headers(), body: options.body ? JSON.stringify(options.body) : undefined });
  const text = await response.text();
  let data = {};
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: response.status, data };
}
function member(summary, id) {
  return (summary.members || []).find((entry) => entry.memberId === id);
}
async function summaryFor(memberId, range = "all") {
  const result = await api(`/api/summary?range=${range}&memberId=${encodeURIComponent(memberId)}`);
  assert(result.status === 200, `summary ${memberId}/${range} failed`, result.data);
  return result.data;
}
function call(index, ts, overrides = {}) {
  return {
    id: callId(index), ts, accountKey: "acct@x", sessionId: "session-" + index, model: "gemini-3",
    inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0, totalCostUsd: 1,
    ...overrides,
  };
}
async function postCalls(memberId, calls, extra = {}) {
  return api("/api/calls", {
    method: "POST",
    body: {
      memberId, memberName: memberId, deviceId: "dev-a", deviceName: "Device A", os: "test-os", clientVersion: "1.0", sentAt: Math.floor(Date.now() / 1000), calls,
      ...extra,
    },
  });
}
function slice(memberId, sessionId, slicePart, cost, requestCount, ts, extra = {}) {
  return {
    memberId,
    dateUtc: dateUtc(ts), sessionId, slicePart, model: "gemini-3", requestCount,
    inputTokens: 100 * requestCount, outputTokens: 50 * requestCount, cacheReadTokens: 0, cacheCreationTokens: 0,
    totalCostUsd: cost, firstSeenAt: ts - 60, lastSeenAt: ts,
    ...extra,
  };
}
function hourlyBucket(bucketStart, requestCount, cost) {
  return {
    bucketStart, requestCount,
    inputTokens: 100 * requestCount, outputTokens: 50 * requestCount, cacheReadTokens: 0, cacheCreationTokens: 0,
    totalCostUsd: cost, sessionCount: 1, models: ["gemini-3"],
  };
}
async function reportHourly(memberId, buckets, extra = {}) {
  return api("/api/report", {
    method: "POST",
    body: { memberId, memberName: memberId, accountKey: "acct@x", slices: [], hourlyBuckets: buckets, ...extra },
  });
}
async function reportSlices(memberId, slices) {
  return api("/api/report", {
    method: "POST",
    body: { memberId, memberName: memberId, accountKey: "acct@x", slices, hourlyBuckets: [] },
  });
}

try {
  await waitForServer();

  const badAuth = await fetch(base + "/api/summary?range=all", { headers: { "x-proxy-secret": "test-proxy-secret", authorization: "Bearer wrong-key" } });
  assert(badAuth.status === 401, "bad auth should be rejected", { status: badAuth.status });
  let result;

  result = await api("/api/summary?range=all&memberId=olddup");
  const olddup = member(result.data, "olddup");
  assert(olddup && closeEnough(olddup.totalCostUsd, 2), "old duplicate legacy+split rows should count once", olddup);

  // Startup seeded a 'default' device for the offline olddup member from its last report time;
  // once a named device reports, the legacy entry is the same machine and disappears.
  let seeded = (result.data.devices || []).find((entry) => entry.memberId === "olddup" && entry.deviceId === "default");
  assert(seeded && seeded.clientVersion === "", "startup should seed offline member devices", result.data.devices);
  result = await api("/api/report", { method: "POST", body: { memberId: "olddup", memberName: "olddup", accountKey: "acct@x", deviceId: "named-1", deviceName: "Named One", clientVersion: "2.0", slices: [], hourlyBuckets: [] } });
  assert(result.status === 200, "named device report failed", result.data);
  result = await api("/api/summary?range=all&memberId=olddup");
  const devicesAfterNamed = (result.data.devices || []).filter((entry) => entry.memberId === "olddup");
  assert(devicesAfterNamed.some((entry) => entry.deviceId === "named-1"), "named device missing", devicesAfterNamed);
  assert(!devicesAfterNamed.some((entry) => entry.deviceId === "default"), "default device should hide once a named device reports", devicesAfterNamed);

  // Same batch twice, then the same call from another device: still one request.
  const batch = [call(1, now - 100, { sessionId: "idem" }), call(2, now - 90, { sessionId: "idem" })];
  result = await postCalls("idem", batch);
  assert(result.status === 200 && result.data.acceptedCalls === 2, "first calls batch failed", result);
  result = await postCalls("idem", batch);
  assert(result.status === 200, "repeated calls batch failed", result);
  result = await postCalls("idem", [batch[0]], { deviceId: "dev-b", deviceName: "Device B" });
  assert(result.status === 200, "cross-device resend failed", result);
  let summary = await summaryFor("idem");
  const idem = member(summary, "idem");
  assert(idem && idem.requestCount === 2 && closeEnough(idem.totalCostUsd, 2), "idempotent call total mismatch", idem);

  // Two different devices in the same hour both count.
  const hourTs = Math.floor((now - 120) / 3600) * 3600 + 60;
  await postCalls("hourly", [call(10, hourTs, { sessionId: "h1" })], { deviceId: "dev-a" });
  await postCalls("hourly", [call(11, hourTs + 10, { sessionId: "h2" })], { deviceId: "dev-b", deviceName: "Device B" });
  summary = await summaryFor("hourly", "1h");
  assert(closeEnough(member(summary, "hourly")?.requestCount, 2), "same-hour calls from two devices mismatch", summary.members);

  // Legacy + split rows of one session count once in either arrival order.
  for (const [memberId, firstLegacy] of [["ordera", true], ["orderb", false]]) {
    const first = firstLegacy ? slice(memberId, "mixed", "", 99, 1, now - 500) : slice(memberId, "mixed", "gemini", 2, 1, now - 500);
    const second = firstLegacy ? slice(memberId, "mixed", "gemini", 2, 1, now - 500) : slice(memberId, "mixed", "", 99, 1, now - 500);
    result = await reportSlices(memberId, [first]);
    assert(result.status === 200, "first order slice failed", result.data);
    result = await reportSlices(memberId, [second]);
    assert(result.status === 200, "second order slice failed", result.data);
    summary = await summaryFor(memberId);
    assert(closeEnough(member(summary, memberId)?.totalCostUsd, 2), "legacy+split double counted", { memberId, members: summary.members });
  }

  // Calls and slices of one session count once; incomplete calls lose to the slice, complete calls win on a tie.
  const sliceTs = now - 400;
  await reportSlices("partial", [slice("partial", "partial-session", "gemini", 30, 3, sliceTs)]);
  await postCalls("partial", [
    call(20, sliceTs - 10, { sessionId: "partial-session" }),
    call(21, sliceTs, { sessionId: "partial-session" }),
  ]);
  summary = await summaryFor("partial");
  assert(closeEnough(member(summary, "partial")?.totalCostUsd, 30), "slice should win while calls are incomplete", summary.members);
  await postCalls("partial", [call(22, sliceTs + 10, { sessionId: "partial-session" })]);
  summary = await summaryFor("partial");
  assert(closeEnough(member(summary, "partial")?.totalCostUsd, 3), "complete calls should win on tie", summary.members);

  // Nothing is pruned at the weekly reset; exact call timestamps decide the current cycle.
  const reset = now + 5 * day;
  const windowStart = reset - 7 * day;
  const tiers = [{ name: "agy_gemini_weekly", utilization: 50, remainingPct: 50, resetsAt: iso(reset) }];
  result = await api("/api/report", { method: "POST", body: { memberId: "retain", memberName: "retain", accountKey: "acct@x", slices: [], hourlyBuckets: [], quotaSnapshot: { tiers } } });
  assert(result.status === 200, "retention quota report failed", result.data);
  await postCalls("retain", [
    call(30, windowStart - 3600, { sessionId: "span", totalCostUsd: 5 }),
    call(31, windowStart + 3600, { sessionId: "span", totalCostUsd: 2 }),
  ]);
  summary = await summaryFor("retain", "all");
  assert(closeEnough(member(summary, "retain")?.totalCostUsd, 7), "old usage missing in all range", summary.members);
  summary = await summaryFor("retain", "7d");
  assert(closeEnough(member(summary, "retain")?.totalCostUsd, 7), "old usage missing in 7d range", summary.members);
  summary = await summaryFor("retain", "current_week");
  assert(closeEnough(member(summary, "retain")?.totalCostUsd, 2), "pre-reset call leaked into current week", summary.members);

  // Unattributed calls are listed but excluded; assignment includes them and undo excludes them again.
  await postCalls("unassigned", [call(40, now - 60, { sessionId: "u1", accountKey: null, totalCostUsd: 4 })]);
  summary = await summaryFor("unassigned");
  assert(!member(summary, "unassigned"), "unassigned call should be excluded", summary.members);
  let unattributed = (summary.unattributed || []).find((entry) => entry.memberId === "unassigned");
  assert(unattributed && closeEnough(unattributed.totalCostUsd, 4) && unattributed.assignedTo === null, "unassigned row missing", summary.unattributed);
  result = await api("/api/assignments", { method: "POST", body: { memberId: "unassigned", accountKey: "acct@x" } });
  assert(result.status === 200, "assignment failed", result.data);
  summary = await summaryFor("unassigned");
  assert(closeEnough(member(summary, "unassigned")?.totalCostUsd, 4), "assigned call not included", summary.members);
  unattributed = (summary.unattributed || []).find((entry) => entry.memberId === "unassigned");
  assert(unattributed && unattributed.assignedTo === "acct@x", "assigned row should stay listed for undo", unattributed);
  result = await api("/api/assignments?memberId=unassigned", { method: "DELETE" });
  assert(result.status === 200, "assignment undo failed", result.data);
  summary = await summaryFor("unassigned");
  assert(!member(summary, "unassigned"), "undone assignment should exclude calls again", summary.members);

  // A resend may correct counters but must not erase a known account with ''.
  await postCalls("keepacct", [call(50, now - 50, { sessionId: "keep", accountKey: "acct@x", totalCostUsd: 1 })]);
  await postCalls("keepacct", [call(50, now - 50, { sessionId: "keep", accountKey: null, totalCostUsd: 2 })]);
  summary = await summaryFor("keepacct");
  const keep = member(summary, "keepacct");
  assert(keep && closeEnough(keep.totalCostUsd, 2) && keep.accountKeys.includes("acct@x"), "empty account overwrote a set account or correction lost", keep);

  // Empty calls are a heartbeat and update seen_at.
  await postCalls("heartbeat", []);
  summary = await summaryFor("heartbeat");
  const deviceBefore = (summary.devices || []).find((entry) => entry.memberId === "heartbeat" && entry.deviceId === "dev-a");
  assert(deviceBefore, "heartbeat device missing", summary.devices);
  await sleep(1100);
  await postCalls("heartbeat", []);
  summary = await summaryFor("heartbeat");
  const deviceAfter = (summary.devices || []).find((entry) => entry.memberId === "heartbeat" && entry.deviceId === "dev-a");
  assert(deviceAfter && deviceAfter.seenAt > deviceBefore.seenAt, "heartbeat did not update seen_at", { deviceBefore, deviceAfter });

  // ultra20 at 50%: capacity is 20 * $120, used $1200, untracked is used minus tracked usage.
  result = await api("/api/settings", { method: "PUT", body: { plan: "ultra20", proBaseUsd: { gemini: 120, third_party: null } } });
  assert(result.status === 200 && result.data.plan === "ultra20", "settings write failed", result.data);
  await postCalls("quotauser", [call(60, windowStart + 7200, { sessionId: "q1", totalCostUsd: 600 })]);
  summary = await summaryFor("quotauser", "current_week");
  const untracked = (summary.untracked || []).find((entry) => entry.pool === "gemini");
  assert(untracked && closeEnough(untracked.capacityUsd, 2400) && closeEnough(untracked.usedUsd, 1200), "untracked capacity/used mismatch", untracked);
  assert(closeEnough(untracked.untrackedUsd, untracked.usedUsd - untracked.trackedUsd) && closeEnough(untracked.untrackedPct, (untracked.untrackedUsd / untracked.capacityUsd) * 100), "untracked maths mismatch", untracked);
  assert(closeEnough(summary.capacityEstimate.gemini, untracked.trackedUsd / 0.5 / 20), "capacity estimate mismatch", summary.capacityEstimate);
  result = await api("/api/settings", { method: "PUT", body: { plan: "", proBaseUsd: { gemini: 120, third_party: null } } });
  assert(result.status === 200, "settings reset failed", result.data);
  summary = await summaryFor("quotauser", "current_week");
  const nullUntracked = (summary.untracked || []).find((entry) => entry.pool === "gemini");
  assert(nullUntracked && nullUntracked.capacityUsd === null && nullUntracked.untrackedUsd === null, "untracked should be null without a plan", nullUntracked);

  // Upgrade case: three hours exist as hourly rows of legacy device 'default' AND of the new
  // uuid device, plus matching calls. 24h/custom totals and the timeline count each hour once.
  const upBase = Math.floor((now - 5 * 3600) / 3600) * 3600;
  const upHours = [upBase, upBase + 3600, upBase + 7200];
  for (const memberId of ["upgrade", "upgrade2"]) {
    result = await reportHourly(memberId, upHours.map((hour) => hourlyBucket(hour, 2, 2)));
    assert(result.status === 200, "legacy hourly report failed", result.data);
    result = await reportHourly(memberId, upHours.map((hour) => hourlyBucket(hour, 2, 2)), { deviceId: "uuid-dev", deviceName: "Upgraded" });
    assert(result.status === 200, "uuid hourly report failed", result.data);
  }
  const upCalls = [];
  upHours.forEach((hour, hourIndex) => {
    upCalls.push(call(200 + hourIndex * 2, hour + 10, { sessionId: "upg-" + hourIndex }));
    upCalls.push(call(201 + hourIndex * 2, hour + 20, { sessionId: "upg-" + hourIndex }));
  });
  result = await postCalls("upgrade", upCalls, { deviceId: "uuid-dev", deviceName: "Upgraded" });
  assert(result.status === 200, "upgrade calls failed", result);
  for (const memberId of ["upgrade", "upgrade2"]) {
    summary = await summaryFor(memberId, "24h");
    const upgraded = member(summary, memberId);
    assert(upgraded && upgraded.requestCount === 6 && closeEnough(upgraded.totalCostUsd, 6), `upgraded hourly+calls double counted in 24h for ${memberId}`, upgraded);
    const timelineRequests = (summary.timeline || []).reduce((total, bucket) => {
      const entry = (bucket.members || []).find((item) => item.memberId === memberId);
      return total + (entry ? entry.requestCount : 0);
    }, 0);
    assert(timelineRequests === 6, `timeline double counted for ${memberId}`, { timelineRequests });
    summary = await api(`/api/summary?startAt=${upBase - 10}&endAt=${upBase + 7300}&memberId=${memberId}`);
    const customUpgraded = member(summary.data, memberId);
    assert(customUpgraded && customUpgraded.requestCount === 6 && closeEnough(customUpgraded.totalCostUsd, 6), `upgraded double counted in custom range for ${memberId}`, customUpgraded);
  }

  // Two accounts of one member/device in the same hour resolve per account: with matching
  // calls the hour counts once; without calls both accounts' hourly rows are summed.
  const twoHour = Math.floor((now - 3 * 3600) / 3600) * 3600;
  for (const memberId of ["twoacct", "twoacct2"]) {
    result = await reportHourly(memberId, [hourlyBucket(twoHour, 2, 2)], { deviceId: "dev-two", accountKey: "acct@x" });
    assert(result.status === 200, "twoacct hourly x failed", result.data);
    result = await reportHourly(memberId, [hourlyBucket(twoHour, 3, 3)], { deviceId: "dev-two", accountKey: "acct2@y" });
    assert(result.status === 200, "twoacct hourly y failed", result.data);
  }
  result = await postCalls("twoacct", [
    call(360, twoHour + 10, { sessionId: "ta1", accountKey: "acct@x" }),
    call(361, twoHour + 20, { sessionId: "ta1", accountKey: "acct@x" }),
    call(362, twoHour + 30, { sessionId: "ta2", accountKey: "acct2@y" }),
    call(363, twoHour + 40, { sessionId: "ta2", accountKey: "acct2@y" }),
    call(364, twoHour + 50, { sessionId: "ta2", accountKey: "acct2@y" }),
  ], { deviceId: "dev-two" });
  assert(result.status === 200, "twoacct calls failed", result);
  for (const memberId of ["twoacct", "twoacct2"]) {
    summary = await summaryFor(memberId, "24h");
    const two = member(summary, memberId);
    assert(two && two.requestCount === 5 && closeEnough(two.totalCostUsd, 5), `two-account hour miscounted for ${memberId}`, two);
  }

  // Carbon drains the quota three times as fast, so its cost counts x3 from every source;
  // an hourly bucket mixing models carries no per-model cost and stays unweighted.
  const carbonModel = "gemini-4-carbon-high";
  await postCalls("carboncalls", [
    call(370, now - 300, { sessionId: "cb1", model: carbonModel, totalCostUsd: 2 }),
    call(371, now - 290, { sessionId: "cb1", model: "gemini-4-neon-high", totalCostUsd: 5 }),
  ]);
  for (const range of ["all", "24h", "current_week"]) {
    summary = await summaryFor("carboncalls", range);
    const carbon = member(summary, "carboncalls");
    assert(carbon && closeEnough(carbon.totalCostUsd, 11) && closeEnough(carbon.poolUsage.gemini.totalCostUsd, 11) && carbon.requestCount === 2, `carbon calls not weighted in ${range}`, carbon);
  }
  await reportSlices("carbonslice", [{ ...slice("carbonslice", "cb2", "gemini", 4, 2, now - 400), model: carbonModel }]);
  summary = await summaryFor("carbonslice");
  assert(closeEnough(member(summary, "carbonslice")?.totalCostUsd, 12), "carbon slice not weighted", summary.members);
  await reportHourly("carbonhour", [{ ...hourlyBucket(twoHour, 2, 2), models: [carbonModel] }], { accountKey: "acct@x" });
  await reportHourly("carbonmixed", [{ ...hourlyBucket(twoHour, 2, 2), models: [carbonModel, "gemini-4-neon-high"] }], { accountKey: "acct@x" });
  summary = await summaryFor("carbonhour", "24h");
  const carbonHour = member(summary, "carbonhour");
  assert(carbonHour && closeEnough(carbonHour.totalCostUsd, 6) && closeEnough(carbonHour.poolUsage.gemini.totalCostUsd, 6), "carbon hour not weighted", carbonHour);
  summary = await summaryFor("carbonmixed", "24h");
  assert(closeEnough(member(summary, "carbonmixed")?.totalCostUsd, 2), "mixed hour should stay unweighted", summary.members);
  await postCalls("carbonloose", [call(372, now - 280, { sessionId: "cb3", model: carbonModel, accountKey: null, totalCostUsd: 2 })]);
  summary = await summaryFor("carbonloose");
  assert(closeEnough((summary.unattributed || []).find((entry) => entry.memberId === "carbonloose")?.totalCostUsd, 6), "unattributed carbon not weighted", summary.unattributed);

  // A custom range cutting through an hour only counts the calls inside the exact bounds,
  // even though the full-hour comparison picked the calls candidate.
  const cutHour = Math.floor((now - 3600) / 3600) * 3600;
  await postCalls("cut", [
    call(300, cutHour + 100, { sessionId: "cut-session", totalCostUsd: 3 }),
    call(301, cutHour + 2000, { sessionId: "cut-session", totalCostUsd: 5 }),
  ]);
  summary = await api(`/api/summary?startAt=${cutHour + 1500}&endAt=${cutHour + 3000}&memberId=cut`);
  const cut = member(summary.data, "cut");
  assert(cut && cut.requestCount === 1 && closeEnough(cut.totalCostUsd, 5), "custom range cutting an hour should count only inside calls", cut);

  // A problem reported through /api/calls survives a following /api/report without the field.
  await postCalls("problemmember", [call(310, now - 30, { sessionId: "p1" })], { problem: "test-problem" });
  result = await api("/api/report", { method: "POST", body: { memberId: "problemmember", memberName: "problemmember", accountKey: "acct@x", deviceId: "dev-a", deviceName: "Device A", clientVersion: "1.0", slices: [], hourlyBuckets: [] } });
  assert(result.status === 200, "problem overwrite report failed", result.data);
  summary = await summaryFor("problemmember");
  const problemDevice = (summary.devices || []).find((entry) => entry.memberId === "problemmember" && entry.deviceId === "dev-a");
  assert(problemDevice && problemDevice.problem === "test-problem", "report erased the calls problem", problemDevice);

  // Merged member: assignment through the sourceMemberId of the unattributed row works.
  await postCalls("src-m", [call(320, now - 40, { sessionId: "m1", accountKey: null, totalCostUsd: 7 })]);
  result = await api("/api/merges", { method: "POST", body: { sourceMemberId: "src-m", targetMemberId: "dst-m", targetMemberName: "dst-m" } });
  assert(result.status === 200, "merge failed", result.data);
  summary = await summaryFor("dst-m");
  const mergedRow = (summary.unattributed || []).find((entry) => entry.sourceMemberId === "src-m");
  assert(mergedRow && mergedRow.memberId === "dst-m", "unattributed row should resolve the merge and carry the source id", summary.unattributed);
  result = await api("/api/assignments", { method: "POST", body: { memberId: mergedRow.sourceMemberId, accountKey: "acct@x" } });
  assert(result.status === 200, "merged assignment failed", result.data);
  summary = await summaryFor("dst-m");
  assert(closeEnough(member(summary, "dst-m")?.totalCostUsd, 7), "merged assignment did not include the calls", summary.members);
  result = await api("/api/assignments?memberId=src-m", { method: "DELETE" });
  assert(result.status === 200, "merged undo failed", result.data);
  summary = await summaryFor("dst-m");
  assert(!member(summary, "dst-m"), "merged undo should exclude the calls again", summary.members);
  await api("/api/merges?sourceMemberId=src-m", { method: "DELETE" });

  // Quota deltas of split slices show exactly once when the calls source wins, even when the
  // session's rows group into several buckets; a session spanning the reset keeps the delta.
  await reportSlices("delta", [
    slice("delta", "delta-session", "gemini", 1, 1, now - 300, {
      quotaDelta5hPct: 2, quotaDeltaWeeklyPct: 5, quotaDeltas: { agy_gemini_weekly: 5 },
    }),
  ]);
  await postCalls("delta", [
    call(330, now - 300, { sessionId: "delta-session", model: "gemini-3" }),
    call(331, now - 290, { sessionId: "delta-session", model: "gemini-4" }),
  ]);
  summary = await summaryFor("delta");
  const deltaMember = member(summary, "delta");
  assert(deltaMember && closeEnough(deltaMember.quotaDeltaWeeklyPct, 5) && closeEnough(deltaMember.quotaDelta5hPct, 2), "quota deltas should show once with source calls", deltaMember);

  await reportSlices("deltaspan", [
    slice("deltaspan", "span-session", "gemini:pre", 4, 1, windowStart - 3600),
    slice("deltaspan", "span-session", "gemini", 1, 1, windowStart + 3600, {
      quotaDelta5hPct: 0, quotaDeltaWeeklyPct: 7, quotaDeltas: { agy_gemini_weekly: 7 },
    }),
  ]);
  await postCalls("deltaspan", [
    call(340, windowStart - 3600, { sessionId: "span-session", totalCostUsd: 4 }),
    call(341, windowStart + 3600, { sessionId: "span-session", totalCostUsd: 1 }),
  ]);
  summary = await summaryFor("deltaspan", "current_week");
  const spanMember = member(summary, "deltaspan");
  assert(spanMember && closeEnough(spanMember.totalCostUsd, 1), "spanning session should count only post-reset calls", spanMember);
  assert(closeEnough(spanMember.quotaDeltaWeeklyPct, 7), "spanning session delta lost or doubled in current week", spanMember);
  summary = await summaryFor("deltaspan", "all");
  const spanAll = member(summary, "deltaspan");
  assert(spanAll && closeEnough(spanAll.quotaDeltaWeeklyPct, 7), "spanning session delta should show once in all range", spanAll);

  // A resend with a different sentAt skew keeps the originally stored date and totals.
  const skewTs = now - 7200;
  result = await postCalls("skew", [call(350, skewTs, { sessionId: "skew-session", totalCostUsd: 3 })], { sentAt: now - 3600 });
  assert(result.status === 200, "skewed batch failed", result);
  summary = await summaryFor("skew");
  const skewFirst = member(summary, "skew");
  assert(skewFirst && skewFirst.requestCount === 1 && closeEnough(skewFirst.totalCostUsd, 3), "skewed first insert missing", skewFirst);
  const skewSessionBefore = (summary.sessions || []).find((entry) => entry.sessionId === "skew-session");
  result = await postCalls("skew", [call(350, skewTs, { sessionId: "skew-session", totalCostUsd: 3 })], { sentAt: now });
  assert(result.status === 200, "unskewed resend failed", result);
  summary = await summaryFor("skew");
  const skewSecond = member(summary, "skew");
  assert(skewSecond && skewSecond.requestCount === 1 && closeEnough(skewSecond.totalCostUsd, 3), "skew resend changed totals", skewSecond);
  const skewSessionAfter = (summary.sessions || []).find((entry) => entry.sessionId === "skew-session");
  assert(skewSessionBefore && skewSessionAfter && skewSessionAfter.lastSeenAt === skewSessionBefore.lastSeenAt, "skew resend moved the stored timestamps", { skewSessionBefore, skewSessionAfter });

  // Invalid settings are rejected instead of silently coerced to defaults.
  for (const body of [
    { plan: "ultra100", proBaseUsd: { gemini: 120, third_party: null } },
    { plan: "pro", proBaseUsd: { gemini: -5, third_party: null } },
    { plan: "pro", proBaseUsd: { gemini: "abc", third_party: null } },
  ]) {
    result = await api("/api/settings", { method: "PUT", body });
    assert(result.status === 400, "invalid settings should return 400", { body, result });
  }

  result = await postCalls("toomany", Array.from({ length: 501 }, (_, index) => call(1000 + index, now - 10)));
  assert(result.status === 400, "501 calls should return 400", result);

  console.log("calls-e2e-passed", JSON.stringify({
    oldDuplicateCost: olddup.totalCostUsd,
    idempotentRequests: idem.requestCount,
    untrackedUsd: untracked.untrackedUsd,
  }));
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => server.once("exit", resolve));
}
