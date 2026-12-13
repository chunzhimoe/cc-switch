import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import fs from "node:fs";

const dbPath = "/tmp/test-reset-windows.db";
const port = 18789;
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
const geminiReset = now + 7 * day - 2 * 3600;
const geminiWindowStart = geminiReset - 7 * day;
const claudeReset = now + 10 * 3600;
const claudeWindowStart = claudeReset - 7 * day;
const tiers = [
  { name: "agy_gemini_weekly", utilization: 4, remainingPct: 96, resetsAt: iso(geminiReset) },
  { name: "agy_third_party_weekly", utilization: 6, remainingPct: 94, resetsAt: iso(claudeReset) },
  { name: "agy_gemini_five_hour", utilization: 10, remainingPct: 90, resetsAt: iso(now + 3 * 3600) },
];
const tiersJson = JSON.stringify(tiers);

const setup = new DatabaseSync(dbPath);
setup.exec(fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
setup.prepare(`INSERT INTO quota_snapshots (account_key, member_id, member_name, tiers_json, min_remaining_pct, captured_at)
VALUES (?, ?, ?, ?, ?, ?)`).run("acct@x", "a", "Member A", tiersJson, 90, now - 8 * day);
setup.prepare(`INSERT INTO quota_snapshots (account_key, member_id, member_name, tiers_json, min_remaining_pct, captured_at)
VALUES (?, ?, ?, ?, ?, ?)`).run("acct@x", "a", "Member A", tiersJson, 90, now - 60);
const altSeedTiers = [{ name: "agy_claude_gpt_weekly", utilization: 0, remainingPct: 100, resetsAt: iso(now + 10 * 3600) }];
setup.prepare(`INSERT INTO quota_snapshots (account_key, member_id, member_name, tiers_json, min_remaining_pct, captured_at)
VALUES (?, ?, ?, ?, ?, ?)`).run("alt@x", "c", "Member C", JSON.stringify(altSeedTiers), 100, now - 8 * day);

function insertSlice(memberId, memberName, sessionId, model, cost, lastSeenAt) {
  setup.prepare(`INSERT INTO usage_slices (
    member_id, member_name, account_key, date_utc, session_id, model,
    request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
    total_cost_usd, quota_deltas_json, first_seen_at, last_seen_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    memberId,
    memberName,
    "acct@x",
    dateUtc(lastSeenAt),
    sessionId,
    model,
    1,
    100,
    50,
    0,
    0,
    cost,
    "{}",
    lastSeenAt - 60,
    lastSeenAt,
    lastSeenAt,
  );
}
insertSlice("a", "Member A", "a-recent-gemini", "gemini-4-neon-high", 10, now - 3600);
insertSlice("a", "Member A", "a-old-gemini", "gemini-4-neon-high", 5, now - 3 * day);
insertSlice("b", "Member B", "b-claude", "claude-opus-4-5", 20, now - 3 * day);
setup.close();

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
async function api(path, options = {}) {
  const response = await fetch(base + path, { method: options.method || "GET", headers: headers(), body: options.body ? JSON.stringify(options.body) : undefined });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}
function findMember(summary, id) {
  return (summary.members || []).find((member) => member.memberId === id);
}
function findTier(member, tierName) {
  return (member?.weeklyQuotaTiers || []).find((tier) => tier.tierName === tierName);
}
function reportBody(memberId, memberName, accountKey, quotaTiers, slices = []) {
  return {
    memberId,
    memberName,
    accountKey,
    slices,
    hourlyBuckets: [],
    quotaSnapshot: { tiers: quotaTiers },
  };
}
function sliceBody(sessionId, model, cost, lastSeenAt) {
  return {
    dateUtc: dateUtc(lastSeenAt),
    sessionId,
    model,
    requestCount: 1,
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalCostUsd: cost,
    firstSeenAt: lastSeenAt - 60,
    lastSeenAt,
  };
}

try {
  await waitForServer();

  let result = await api("/api/summary?range=current_week");
  assert(result.status === 200, "current_week summary failed", result.data);
  const summary = result.data;
  assert(summary.windowStart === geminiWindowStart, "current_week windowStart is not Gemini window start", { actual: summary.windowStart, expected: geminiWindowStart });
  assert(summary.windowEnd === geminiReset, "current_week windowEnd is not Gemini reset", { actual: summary.windowEnd, expected: geminiReset });
  // Each pool counts inside its own cycle: Gemini after the Gemini reset, Claude/GPT inside the
  // (earlier-starting) Claude window. The old pre-reset Gemini session is excluded.
  assert(closeEnough(summary.familyTotalByPool.gemini.totalCostUsd, 10), "Gemini pool should only include post-Gemini-reset usage", summary.familyTotalByPool);
  assert(closeEnough(summary.familyTotalByPool.third_party.totalCostUsd, 20), "Claude/GPT pool should include usage inside the Claude window", summary.familyTotalByPool);
  assert(closeEnough(summary.familyTotal.totalCostUsd, 30), "familyTotal should be the sum of both pools in their own cycles", summary.familyTotal);

  const memberA = findMember(summary, "a");
  const memberB = findMember(summary, "b");
  assert(memberA, "member A missing", summary.members);
  assert(memberB, "member B missing", summary.members);
  assert(closeEnough(memberB.poolUsage.gemini.totalCostUsd, 0), "member B has no Gemini usage", memberB);
  assert(closeEnough(memberB.poolUsage.third_party.totalCostUsd, 20), "member B Claude cost should be counted in the Claude pool", memberB);
  const bThirdParty = findTier(memberB, "agy_third_party_weekly");
  assert(bThirdParty, "member B third-party tier missing", memberB.weeklyQuotaTiers);
  assert(closeEnough(bThirdParty.memberSharePct, 100), "member B Claude share mismatch", bThirdParty);
  assert(closeEnough(bThirdParty.memberUsedPct, 6), "member B Claude used pct mismatch", bThirdParty);
  const aGemini = findTier(memberA, "agy_gemini_weekly");
  assert(aGemini, "member A Gemini tier missing", memberA.weeklyQuotaTiers);
  assert(closeEnough(aGemini.memberSharePct, 100), "member A Gemini share mismatch", aGemini);
  assert(closeEnough(aGemini.memberUsedPct, 4), "member A Gemini used pct mismatch", aGemini);
  const thirdCycle = (summary.ultraOverview?.cycleTiers || []).find((tier) => tier.tierName === "agy_third_party_weekly");
  assert(thirdCycle && thirdCycle.windowStart === claudeWindowStart, "third-party cycle tier window mismatch", { actual: thirdCycle, expected: claudeWindowStart });

  result = await api("/api/summary?range=current_week&memberId=b");
  assert(result.status === 200, "member B current_week summary failed", result.data);
  assert(result.data.myUsage && result.data.myUsage.memberId === "b", "member B myUsage missing", result.data.myUsage);
  assert(findTier(result.data.myUsage, "agy_third_party_weekly"), "member B myUsage third-party tier missing", result.data.myUsage);

  result = await api("/api/report", { method: "POST", body: reportBody("a", "Member A", "acct@x", tiers) });
  assert(result.status === 200, "empty member A report failed", result.data);
  result = await api("/api/summary?range=current_week");
  assert(result.status === 200, "post-report current_week summary failed", result.data);
  const afterReportB = findMember(result.data, "b");
  const afterReportBThirdParty = findTier(afterReportB, "agy_third_party_weekly");
  assert(afterReportBThirdParty && closeEnough(afterReportBThirdParty.memberSharePct, 100), "member B Claude share was pruned or lost after report", afterReportB);

  const altReset = now + 10 * 3600;
  const altTiers = [{ name: "agy_claude_gpt_weekly", utilization: 8, remainingPct: 92, resetsAt: iso(altReset) }];
  result = await api("/api/report", {
    method: "POST",
    body: reportBody("c", "Member C", "alt@x", altTiers, [sliceBody("c-claude", "claude-opus-4-5", 8, now - 3600)]),
  });
  assert(result.status === 200, "alt account report failed", result.data);
  result = await api("/api/summary?range=current_week&accountKey=alt@x");
  assert(result.status === 200, "alt account summary failed", result.data);
  const memberC = findMember(result.data, "c");
  const cClaudeGpt = findTier(memberC, "agy_claude_gpt_weekly");
  assert(cClaudeGpt && closeEnough(cClaudeGpt.memberSharePct, 100), "agy_claude_gpt_weekly did not bucket as third-party", memberC);
  assert(cClaudeGpt && closeEnough(cClaudeGpt.memberUsedPct, 8), "agy_claude_gpt_weekly member usage mismatch", cClaudeGpt);

  console.log("reset-windows-e2e-passed", JSON.stringify({
    windowStart: summary.windowStart,
    windowEnd: summary.windowEnd,
    familyCost: summary.familyTotal.totalCostUsd,
    memberBClaudeCost: memberB.poolUsage.third_party.totalCostUsd,
    memberBClaudeShare: bThirdParty.memberSharePct,
    memberBClaudeUsed: bThirdParty.memberUsedPct,
    memberAGeminiShare: aGemini.memberSharePct,
    postReportBClaudeShare: afterReportBThirdParty.memberSharePct,
    claudeGptBucketShare: cClaudeGpt.memberSharePct,
  }));
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => server.once("exit", resolve));
}
