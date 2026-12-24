// Renders the dashboard in jsdom against a real /api/summary response and checks the pool split
// and per-member colors end up in the DOM. jsdom is resolved from the cc-switch checkout.
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const candidates = [path.resolve(here, "../../node_modules"), path.resolve(here, "../../cc-switch/node_modules")];
const modulesDir = candidates.find((dir) => fs.existsSync(path.join(dir, "jsdom")));
if (!modulesDir) {
  console.log("dashboard-render-skipped (jsdom not found)");
  process.exit(0);
}
const { JSDOM } = createRequire(path.join(modulesDir, "noop.js"))("jsdom");

const dbPath = path.join(os.tmpdir(), "agy-family-test-dashboard.db");
const port = 18791;
const base = `http://127.0.0.1:${port}`;
for (const suffix of ["", "-wal", "-shm"]) {
  try { fs.unlinkSync(dbPath + suffix); } catch {}
}
function assert(condition, message, extra) {
  if (!condition) throw new Error(message + (extra !== undefined ? " " + JSON.stringify(extra) : ""));
}
const now = Math.floor(Date.now() / 1000);
const iso = (secs) => new Date(secs * 1000).toISOString();

const setup = new DatabaseSync(dbPath);
setup.exec(fs.readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
setup.prepare(`INSERT INTO quota_snapshots (account_key, member_id, member_name, tiers_json, min_remaining_pct, captured_at)
VALUES ('acct@x', 'noot', 'noot', ?, 80, ?)`).run(JSON.stringify([
  { name: "agy_gemini_weekly", utilization: 20, remainingPct: 80, resetsAt: iso(now + 4 * 86400) },
  { name: "agy_third_party_weekly", utilization: 30, remainingPct: 70, resetsAt: iso(now - 120) },
]), now - 86400);
const insert = setup.prepare(`INSERT INTO usage_slices (member_id, member_name, account_key, date_utc, session_id, slice_part, model,
  request_count, input_tokens, total_cost_usd, quota_deltas_json, first_seen_at, last_seen_at)
  VALUES (?, ?, 'acct@x', ?, ?, ?, ?, 1, 100, ?, ?, ?, ?)`);
for (const [id, session, part, model, cost, deltas] of [
  ["noot", "n1", "gemini", "Gemini 3.8 Flash", 2, '{"agy_gemini_weekly":3}'],
  ["ethan", "e1", "gemini", "Gemini 3.8 Pro", 1, "{}"],
  ["chunzhi", "c1", "third_party", "Claude Opus 4.6", 4, '{"agy_third_party_weekly":2}'],
  ["chunzhi", "c1", "gemini", "Gemini 3.8 Flash", 0.5, "{}"],
]) {
  insert.run(id, id, iso(now - 300).slice(0, 10), session, part, model, cost, deltas, now - 400, now - 300);
}
// New dashboard blocks: a device heartbeat, one unattributed call and a plan for untracked maths.
setup.prepare(`INSERT INTO devices (member_id, device_id, member_name, device_name, os, client_version, problem, seen_at)
  VALUES ('noot', 'dev-1', 'noot', 'Nootbook', 'macos', '9.9', '', ?)`).run(now - 60);
setup.prepare(`INSERT INTO usage_calls (member_id, call_id, member_name, account_key, device_id, device_name, ts, date_utc, session_id, model, pool, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, total_cost_usd, updated_at)
  VALUES ('ethan', ?, 'ethan', '', 'dev-2', 'Ethan PC', ?, ?, 'u1', 'Gemini 3.8 Flash', 'gemini', 100, 50, 0, 0, 1.5, ?)`)
  .run("ab".repeat(32), now - 200, iso(now - 200).slice(0, 10), now - 200);
setup.prepare("INSERT INTO settings (key, value) VALUES ('quota', ?)")
  .run(JSON.stringify({ plan: "ultra20", proBaseUsd: { gemini: 120, third_party: null } }));
setup.close();

const server = spawn(process.execPath, ["server/node-server.mjs"], {
  cwd: path.resolve(here, ".."),
  env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", SQLITE_PATH: dbPath, FAMILY_API_KEY: "test-key", PROXY_SECRET: "test-proxy-secret" },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (chunk) => { serverLog += chunk; });
server.stderr.on("data", (chunk) => { serverLog += chunk; });
const authHeaders = { "x-proxy-secret": "test-proxy-secret", authorization: "Bearer test-key" };

try {
  const deadline = Date.now() + 10000;
  for (;;) {
    try { if ((await fetch(base + "/api/health")).ok) break; } catch {}
    if (Date.now() > deadline) throw new Error("server did not start: " + serverLog);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  const html = await (await fetch(base + "/", { headers: authHeaders })).text();
  const summary = await (await fetch(base + "/api/summary?range=current_week&accountKey=all&scope=all", { headers: authHeaders })).json();

  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: "dangerously",
    url: base + "/",
    beforeParse(window) {
      window.localStorage.setItem("agyFamilyApiKey", "test-key");
      window.fetch = async () => ({ ok: true, status: 200, json: async () => summary });
      window.addEventListener("error", (event) => errors.push(String(event.error || event.message)));
    },
  });
  const { document } = dom.window;
  const settleDeadline = Date.now() + 5000;
  while (!document.querySelector("#memberRows tr") && Date.now() < settleDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert(errors.length === 0, "dashboard script errors", errors);
  const cards = Array.from(document.querySelectorAll("#summaryCards .card")).map((node) => node.textContent);
  assert(cards[0].includes("Gemini 周期费用") && cards[0].includes("$3.5000"), "Gemini cost card mismatch", cards);
  assert(cards[1].includes("Claude / GPT 周期费用") && cards[1].includes("$0.0000"), "Claude cycle restarted at its passed reset", cards);
  assert(cards[3].includes("已重置清零"), "Claude overview should show the reset", cards);
  const quotaText = document.querySelector("#quotaCards").textContent;
  assert(quotaText.includes("已过重置时间，已清零"), "quota card should show the cleared pool", quotaText);
  const rows = Array.from(document.querySelectorAll("#memberRows tr"));
  assert(rows.length === 3, "member rows", rows.length);
  const dotColors = rows.map((row) => row.querySelector(".member-dot").style.background);
  assert(new Set(dotColors).size === 3, "member colors collide in table", dotColors);
  const legendColors = Array.from(document.querySelectorAll("#allocationStrip .member-pill")).map((pill) => pill.style.color);
  assert(legendColors.length >= 3, "allocation strips missing", legendColors);
  const poolBadges = Array.from(document.querySelectorAll("#sessionRows .pool-badge")).map((node) => node.textContent);
  assert(poolBadges.includes("Gemini") && !poolBadges.includes("Claude / GPT"), "session pool badges mismatch (Claude cycle reset)", poolBadges);
  const deviceText = document.querySelector("#deviceRows").textContent;
  assert(deviceText.includes("Nootbook") && deviceText.includes("9.9"), "device row missing", deviceText);
  const unattributedText = document.querySelector("#unattributedList").textContent;
  assert(unattributedText.includes("ethan") && unattributedText.includes("$1.50"), "unattributed row missing", unattributedText);
  const untrackedText = document.querySelector("#untrackedCards").textContent;
  assert(untrackedText.includes("未统计") && untrackedText.includes("$"), "untracked cards missing", untrackedText);
  dom.window.close();
  console.log("dashboard-render-passed", JSON.stringify({ cards: cards.length, memberColors: dotColors }));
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
