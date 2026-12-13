export interface FamilyD1PreparedStatement {
  bind(...values: unknown[]): FamilyD1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<unknown>;
}

export interface FamilyD1Database {
  prepare(query: string): FamilyD1PreparedStatement;
  batch(statements: FamilyD1PreparedStatement[]): Promise<unknown[]>;
}

export interface Env {
  DB?: FamilyD1Database;
  FAMILY_API_KEY?: string;
  FAMILY_NAME?: string;
  UPSTREAM_URL?: string;
  PROXY_SECRET?: string;
}

type DbEnv = Env & { DB: FamilyD1Database };

type SummaryRange =
  | "current_week"
  | "1h"
  | "5h"
  | "24h"
  | "today"
  | "7d"
  | "30d"
  | "all"
  | "custom";

interface UsageSliceInput {
  memberId: string;
  memberName: string;
  accountKey: string;
  deviceId: string;
  deviceName: string;
  dateUtc: string;
  sessionId: string;
  model: string;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalCostUsd: number;
  quotaDelta5hPct: number;
  quotaDeltaWeeklyPct: number;
  quotaDeltas: Record<string, number>;
  firstSeenAt: number;
  lastSeenAt: number;
}

interface HourlyBucketInput {
  memberId: string;
  memberName: string;
  accountKey: string;
  deviceId: string;
  deviceName: string;
  bucketStart: number;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalCostUsd: number;
  sessionCount: number;
  models: string[];
}

interface TimelineMemberUsage {
  memberId: string;
  memberName: string;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  sessionCount: number;
  models: string[];
}

interface SummaryTimelineBucket {
  bucketStart: number;
  bucketEnd: number;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  members: TimelineMemberUsage[];
  source: "hourly" | "slices_fallback";
}

interface UsageActivityRow {
  memberId: string;
  sourceMemberId: string;
  accountKey: string;
  memberName: string;
  deviceId: string;
  deviceName: string;
  bucketStart: number;
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalCostUsd: number;
  sessionCount: number;
  models: string[];
  lastSeenAt: number;
  source: "hourly" | "slices_fallback";
}

interface RangeQuotaDeltaTier {
  tierName: string;
  startUsedPct: number;
  endUsedPct: number;
  deltaPct: number;
  resetsAt: string | null;
}

interface QuotaTierInput {
  name: string;
  utilization: number;
  remainingPct: number;
  resetsAt: string | null;
}

interface UsageShareRow {
  memberId: string;
  memberName: string;
  model: string;
  cost: number;
  tokens: number;
  lastSeenAt: number;
}

interface FamilyTotals {
  requestCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  quotaDelta5hPct: number;
  quotaDeltaWeeklyPct: number;
}

interface MemberWeeklyQuotaTier {
  tierName: string;
  accountUsedPct: number;
  baselineUsedPct?: number;
  trackedUsedPct?: number;
  memberUsedPct: number;
  memberSharePct: number;
  resetsAt: string | null;
  windowStart: number | null;
}

interface MemberDeviceUsage {
  deviceKey: string;
  sourceMemberId: string;
  deviceId: string;
  deviceName: string;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  sessionCount: number;
  lastSeenAt: number;
}

interface MemberMergeRule {
  sourceMemberId: string;
  targetMemberId: string;
  targetMemberName: string;
  updatedAt: number;
}

interface SummaryMember extends FamilyTotals {
  memberId: string;
  memberName: string;
  accountKeys: string[];
  deviceCount: number;
  devices: MemberDeviceUsage[];
  costSharePct: number;
  tokenSharePct: number;
  sessionCount: number;
  lastSeenAt: number;
  weeklyQuotaTiers: MemberWeeklyQuotaTier[];
  maxWeeklyQuotaUsedPct: number;
}

interface SummarySession {
  sessionId: string;
  memberId: string;
  memberName: string;
  deviceId?: string;
  deviceName?: string;
  sourceMemberId?: string;
  model: string;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  quotaDelta5hPct: number;
  quotaDeltaWeeklyPct: number;
  quotaDeltas: Record<string, number>;
  lastSeenAt: number;
}

interface LatestQuota {
  capturedAt: number;
  reportedBy: string;
  accountKey: string;
  deviceId?: string;
  deviceName?: string;
  minRemainingPct: number | null;
  tiers: QuotaTierInput[];
}

interface UltraCycleTierSummary {
  tierName: string;
  accountUsedPct: number;
  remainingPct: number;
  baselineUsedPct: number;
  trackedUsedPct: number;
  resetsAt: string | null;
  windowStart: number | null;
  windowEnd: number | null;
}

interface UltraOverview {
  activeMemberCount: number;
  reportedAccountCount: number;
  latestReportedBy: string | null;
  latestReportedAt: number | null;
  latestReportedAccount: string | null;
  cycleTiers: UltraCycleTierSummary[];
}

interface SummaryResponse {
  familyName: string;
  windowStart: number | null;
  windowEnd: number | null;
  accountKey: string;
  accounts: string[];
  range: SummaryRange;
  generatedAt: number;
  familyTotal: FamilyTotals;
  members: SummaryMember[];
  myUsage: SummaryMember | null;
  sessions: SummarySession[];
  latestQuota: LatestQuota | null;
  timeline: SummaryTimelineBucket[];
  rangeQuotaDelta?: RangeQuotaDeltaTier[];
  ultraOverview: UltraOverview;
  merges: MemberMergeRule[];
  rawMembers: string[];
}

const DEFAULT_FAMILY_NAME = "Google AI Ultra 家庭组";
const MAX_SLICES_PER_REPORT = 1000;
const MAX_SNAPSHOTS_FALLBACK = 5000;
const MAX_HOURLY_PER_REPORT = 500;
const MAX_TIMELINE_BUCKETS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function textEncoder(): TextEncoder {
  return new TextEncoder();
}

function constantTimeEqual(left: string, right: string): boolean {
  const a = textEncoder().encode(left);
  const b = textEncoder().encode(right);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function isAuthorized(request: Request, env: Env): boolean {
  const expected = env.FAMILY_API_KEY || "";
  if (!expected) return true;
  const header = request.headers.get("Authorization") || "";
  const match = /^Bearer\s+(.+)$/.exec(header);
  return !!match && constantTimeEqual(match[1], expected);
}

function familyName(env: Env): string {
  const configured = (env.FAMILY_NAME || "").trim();
  return configured || DEFAULT_FAMILY_NAME;
}

function normalizeKey(value: unknown): string {
  return typeof value === "string"
    ? value.trim().toLowerCase().slice(0, 200)
    : "";
}

function cleanText(
  value: unknown,
  fallback: string,
  maxLength: number,
): string {
  if (typeof value !== "string") return fallback;
  const cleaned = value.trim();
  return (cleaned || fallback).slice(0, maxLength);
}

function parseMemberIdentity(
  rawMemberId: unknown,
  rawMemberName: unknown,
  rawDeviceId?: unknown,
  rawDeviceName?: unknown,
): {
  rawMemberId: string;
  memberId: string;
  memberName: string;
  deviceId: string;
  deviceName: string;
} {
  const rawId = normalizeKey(rawMemberId);
  let memberId = rawId;
  let suffixDevice = "";
  const suffixIndex = rawId.indexOf("__");
  if (
    suffixIndex > 0 &&
    suffixIndex + 2 < rawId.length &&
    rawId.slice(0, suffixIndex) &&
    rawId.slice(suffixIndex + 2)
  ) {
    memberId = rawId.slice(0, suffixIndex);
    suffixDevice = rawId.slice(suffixIndex + 2);
  }
  const deviceId = normalizeKey(rawDeviceId) || suffixDevice || "default";
  const deviceName =
    cleanText(rawDeviceName, "", 120) ||
    (deviceId !== "default" ? deviceId : "");
  let memberName = cleanText(rawMemberName, memberId, 120);
  if (normalizeKey(memberName) === rawId) memberName = memberId;
  return { rawMemberId: rawId, memberId, memberName, deviceId, deviceName };
}

function memberMergeMap(
  rules: MemberMergeRule[],
): Map<string, MemberMergeRule> {
  return new Map(rules.map((rule) => [rule.sourceMemberId, rule]));
}

function resolveMemberIdentity(
  rawMemberId: string,
  rawMemberName: string,
  mergeMap: Map<string, MemberMergeRule>,
): { memberId: string; memberName: string; mergedFrom: string } {
  const parsed = parseMemberIdentity(rawMemberId, rawMemberName);
  let memberId = parsed.memberId;
  let memberName = parsed.memberName;
  let mergedDisplayName = "";
  const seen = new Set<string>([memberId]);
  for (let hop = 0; hop < 8; hop += 1) {
    const rule = mergeMap.get(memberId);
    if (!rule) break;
    if (seen.has(rule.targetMemberId)) break;
    memberId = rule.targetMemberId;
    seen.add(memberId);
    if (rule.targetMemberName) mergedDisplayName = rule.targetMemberName;
  }
  if (!mergedDisplayName) {
    for (const rule of mergeMap.values()) {
      if (rule.targetMemberId === memberId && rule.targetMemberName) {
        mergedDisplayName = rule.targetMemberName;
        break;
      }
    }
  }
  if (mergedDisplayName) memberName = mergedDisplayName;
  return { memberId, memberName, mergedFrom: parsed.rawMemberId };
}

function clampNumber(value: unknown, fallback = 0): number {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function clampPct(value: unknown): number {
  return Math.min(100, clampNumber(value, 0));
}

function clampInteger(value: unknown): number {
  return Math.floor(clampNumber(value, 0));
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function utcDateDaysAgo(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10);
}

function rangeStart(range: SummaryRange): string | null {
  if (range === "today") return utcDateDaysAgo(0);
  if (range === "7d") return utcDateDaysAgo(6);
  if (range === "30d") return utcDateDaysAgo(29);
  return null;
}

function validRange(value: string | null): SummaryRange {
  return value === "current_week" ||
    value === "1h" ||
    value === "5h" ||
    value === "24h" ||
    value === "custom" ||
    value === "today" ||
    value === "7d" ||
    value === "30d" ||
    value === "all"
    ? value
    : "7d";
}

function validDateUtc(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const time = Date.parse(value + "T00:00:00Z");
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
  );
}

function totalTokensOf(row: {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
}): number {
  return (
    row.inputTokens +
    row.outputTokens +
    row.cacheReadTokens +
    row.cacheCreationTokens
  );
}

async function listAccounts(env: DbEnv): Promise<string[]> {
  const result = await env.DB.prepare(
    `SELECT account_key FROM usage_slices
     UNION
     SELECT account_key FROM quota_snapshots
     UNION
     SELECT account_key FROM usage_hourly
     ORDER BY 1`,
  ).all<{ account_key: string }>();
  return (result.results || []).map((row) => row.account_key);
}

async function loadMemberMerges(env: DbEnv): Promise<MemberMergeRule[]> {
  const result = await env.DB.prepare(
    `SELECT source_member_id, target_member_id, target_member_name, updated_at
     FROM member_merges
     ORDER BY source_member_id ASC`,
  ).all<Record<string, unknown>>();
  return (result.results || []).map((row) => ({
    sourceMemberId: String(row.source_member_id || ""),
    targetMemberId: String(row.target_member_id || ""),
    targetMemberName: String(row.target_member_name || ""),
    updatedAt: numberValue(row.updated_at),
  }));
}

async function loadRawMembers(env: DbEnv): Promise<string[]> {
  const result = await env.DB.prepare(
    `SELECT DISTINCT member_id FROM usage_slices
     UNION
     SELECT DISTINCT member_id FROM usage_hourly
     UNION
     SELECT DISTINCT member_id FROM quota_snapshots
     ORDER BY 1`,
  ).all<Record<string, unknown>>();
  return (result.results || [])
    .map((row) => String(row.member_id || ""))
    .filter(Boolean);
}

function sanitizeSlice(
  value: unknown,
  memberId: string,
  memberName: string,
  accountKey: string,
  deviceId: string,
  deviceName: string,
  now: number,
): UsageSliceInput | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const dateUtc = raw.dateUtc;
  if (!validDateUtc(dateUtc)) return null;
  const sessionId = cleanText(raw.sessionId, "", 200);
  if (!sessionId) return null;

  const quotaDeltas: Record<string, number> = {};
  if (
    raw.quotaDeltas &&
    typeof raw.quotaDeltas === "object" &&
    !Array.isArray(raw.quotaDeltas)
  ) {
    for (const [key, delta] of Object.entries(
      raw.quotaDeltas as Record<string, unknown>,
    ).slice(0, 80)) {
      const name = key.trim().slice(0, 120);
      if (name) quotaDeltas[name] = clampNumber(delta, 0);
    }
  }

  const lastSeenAt = clampInteger(raw.lastSeenAt) || now;
  const firstSeenAt = clampInteger(raw.firstSeenAt) || lastSeenAt;
  return {
    memberId,
    memberName,
    accountKey,
    deviceId,
    deviceName,
    dateUtc,
    sessionId,
    model: cleanText(raw.model, "unknown", 200),
    requestCount: clampInteger(raw.requestCount),
    inputTokens: clampInteger(raw.inputTokens),
    outputTokens: clampInteger(raw.outputTokens),
    cacheReadTokens: clampInteger(raw.cacheReadTokens),
    cacheCreationTokens: clampInteger(raw.cacheCreationTokens),
    totalCostUsd: clampNumber(raw.totalCostUsd, 0),
    quotaDelta5hPct: clampPct(raw.quotaDelta5hPct),
    quotaDeltaWeeklyPct: clampPct(raw.quotaDeltaWeeklyPct),
    quotaDeltas,
    firstSeenAt,
    lastSeenAt,
  };
}

function sanitizeHourlyBucket(
  value: unknown,
  memberId: string,
  memberName: string,
  accountKey: string,
  deviceId: string,
  deviceName: string,
  now: number,
): HourlyBucketInput | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const rawBucket = Number(raw.bucketStart);
  if (!Number.isFinite(rawBucket)) return null;
  const bucketStart = Math.floor(rawBucket / 3600) * 3600;
  if (bucketStart < 1_500_000_000 || bucketStart > now + 86400) return null;
  const models = Array.isArray(raw.models)
    ? Array.from(
        new Set(
          raw.models
            .filter((model): model is string => typeof model === "string")
            .map((model) => model.trim().slice(0, 120))
            .filter(Boolean),
        ),
      ).slice(0, 12)
    : [];
  return {
    memberId,
    memberName,
    accountKey,
    deviceId,
    deviceName,
    bucketStart,
    requestCount: clampInteger(raw.requestCount),
    inputTokens: clampInteger(raw.inputTokens),
    outputTokens: clampInteger(raw.outputTokens),
    cacheReadTokens: clampInteger(raw.cacheReadTokens),
    cacheCreationTokens: clampInteger(raw.cacheCreationTokens),
    totalCostUsd: clampNumber(raw.totalCostUsd, 0),
    sessionCount: clampInteger(raw.sessionCount),
    models,
  };
}

function upsertHourlyStatement(
  env: DbEnv,
  bucket: HourlyBucketInput,
  updatedAt: number,
): FamilyD1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO usage_hourly (
       member_id, member_name, account_key, device_id, device_name, bucket_start,
       request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
       total_cost_usd, session_count, models_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(member_id, account_key, device_id, bucket_start) DO UPDATE SET
       member_name = excluded.member_name,
       device_name = CASE WHEN excluded.device_name != '' THEN excluded.device_name ELSE usage_hourly.device_name END,
       request_count = excluded.request_count,
       input_tokens = excluded.input_tokens,
       output_tokens = excluded.output_tokens,
       cache_read_tokens = excluded.cache_read_tokens,
       cache_creation_tokens = excluded.cache_creation_tokens,
       total_cost_usd = excluded.total_cost_usd,
       session_count = excluded.session_count,
       models_json = excluded.models_json,
       updated_at = excluded.updated_at`,
  ).bind(
    bucket.memberId,
    bucket.memberName,
    bucket.accountKey,
    bucket.deviceId,
    bucket.deviceName,
    bucket.bucketStart,
    bucket.requestCount,
    bucket.inputTokens,
    bucket.outputTokens,
    bucket.cacheReadTokens,
    bucket.cacheCreationTokens,
    bucket.totalCostUsd,
    bucket.sessionCount,
    JSON.stringify(bucket.models),
    updatedAt,
  );
}

function upsertSliceStatement(
  env: DbEnv,
  slice: UsageSliceInput,
  updatedAt: number,
): FamilyD1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO usage_slices (
       member_id, member_name, account_key, device_id, device_name, date_utc, session_id, model,
       request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
       total_cost_usd, quota_delta_5h_pct, quota_delta_weekly_pct, quota_deltas_json,
       first_seen_at, last_seen_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(member_id, account_key, date_utc, session_id) DO UPDATE SET
       member_name = excluded.member_name,
       device_id = CASE WHEN excluded.device_id != 'default' THEN excluded.device_id ELSE usage_slices.device_id END,
       device_name = CASE WHEN excluded.device_name != '' THEN excluded.device_name ELSE usage_slices.device_name END,
       model = excluded.model,
       request_count = excluded.request_count,
       input_tokens = excluded.input_tokens,
       output_tokens = excluded.output_tokens,
       cache_read_tokens = excluded.cache_read_tokens,
       cache_creation_tokens = excluded.cache_creation_tokens,
       total_cost_usd = excluded.total_cost_usd,
       quota_delta_5h_pct = excluded.quota_delta_5h_pct,
       quota_delta_weekly_pct = excluded.quota_delta_weekly_pct,
       quota_deltas_json = excluded.quota_deltas_json,
       first_seen_at = MIN(usage_slices.first_seen_at, excluded.first_seen_at),
       last_seen_at = MAX(usage_slices.last_seen_at, excluded.last_seen_at),
       updated_at = excluded.updated_at`,
  ).bind(
    slice.memberId,
    slice.memberName,
    slice.accountKey,
    slice.deviceId,
    slice.deviceName,
    slice.dateUtc,
    slice.sessionId,
    slice.model,
    slice.requestCount,
    slice.inputTokens,
    slice.outputTokens,
    slice.cacheReadTokens,
    slice.cacheCreationTokens,
    slice.totalCostUsd,
    slice.quotaDelta5hPct,
    slice.quotaDeltaWeeklyPct,
    JSON.stringify(slice.quotaDeltas),
    slice.firstSeenAt,
    slice.lastSeenAt,
    updatedAt,
  );
}

function sanitizeQuotaTiers(value: unknown): QuotaTierInput[] {
  if (!Array.isArray(value)) return [];
  const tiers: QuotaTierInput[] = [];
  for (const entry of value.slice(0, 50)) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    const name = cleanText(raw.name, "", 160);
    if (!name) continue;
    tiers.push({
      name,
      utilization: clampPct(raw.utilization),
      remainingPct: clampPct(raw.remainingPct),
      resetsAt:
        typeof raw.resetsAt === "string" &&
        raw.resetsAt &&
        Date.parse(raw.resetsAt) / 1000 > 946_684_800
          ? raw.resetsAt.slice(0, 80)
          : null,
    });
  }
  return tiers;
}

function currentCycleCutoffForAccount(
  latestTiers: QuotaTierInput[] | undefined,
): number | null {
  const starts = (latestTiers || [])
    .filter((tier) => tier.name.endsWith("_weekly"))
    .map((tier) => weeklyWindowForTier(tier)?.windowStart)
    .filter((start): start is number => typeof start === "number");
  return starts.length ? Math.min(...starts) : null;
}

async function pruneExpiredCycleData(
  env: DbEnv,
  accountKey: string,
  cycleCutoff: number,
): Promise<void> {
  const hourlyCutoff = Math.floor(cycleCutoff / 3600) * 3600;
  const sentinel = await env.DB.prepare(
    `SELECT id FROM quota_snapshots
     WHERE account_key = ? AND captured_at < ?
     ORDER BY captured_at DESC, id DESC
     LIMIT 1`,
  )
    .bind(accountKey, cycleCutoff)
    .first<Record<string, unknown>>();
  const statements = [
    env.DB.prepare(
      "DELETE FROM usage_slices WHERE account_key = ? AND last_seen_at < ?",
    ).bind(accountKey, cycleCutoff),
    env.DB.prepare(
      "DELETE FROM usage_hourly WHERE account_key = ? AND bucket_start < ?",
    ).bind(accountKey, hourlyCutoff),
  ];
  if (sentinel && typeof sentinel.id === "number") {
    statements.push(
      env.DB.prepare(
        `DELETE FROM quota_snapshots
         WHERE account_key = ? AND captured_at < ? AND id != ?`,
      ).bind(accountKey, cycleCutoff, sentinel.id),
    );
  } else {
    statements.push(
      env.DB.prepare(
        "DELETE FROM quota_snapshots WHERE account_key = ? AND captured_at < ?",
      ).bind(accountKey, cycleCutoff),
    );
  }
  await env.DB.batch(statements);
}

async function storeQuotaSnapshot(
  env: DbEnv,
  memberId: string,
  memberName: string,
  accountKey: string,
  deviceId: string,
  deviceName: string,
  snapshot: unknown,
  cycleCutoff: number | null = null,
): Promise<void> {
  if (!snapshot || typeof snapshot !== "object") return;
  const raw = snapshot as Record<string, unknown>;
  const tiers = sanitizeQuotaTiers(raw.tiers);
  if (tiers.length === 0) return;
  const capturedAt = nowSeconds();
  const tiersJson = JSON.stringify(tiers);
  const latest = await env.DB.prepare(
    `SELECT captured_at, tiers_json FROM quota_snapshots
     WHERE account_key = ?
     ORDER BY captured_at DESC, id DESC
     LIMIT 1`,
  )
    .bind(accountKey)
    .first<Record<string, unknown>>();
  if (
    latest &&
    Math.abs(capturedAt - numberValue(latest.captured_at)) < 60 &&
    String(latest.tiers_json || "") === tiersJson
  ) {
    return;
  }
  const minRemainingPct = Math.min(...tiers.map((tier) => tier.remainingPct));
  await env.DB.prepare(
    `INSERT INTO quota_snapshots (account_key, member_id, member_name, device_id, device_name, tiers_json, min_remaining_pct, captured_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      accountKey,
      memberId,
      memberName,
      deviceId,
      deviceName,
      tiersJson,
      minRemainingPct,
      capturedAt,
    )
    .run();
  if (cycleCutoff === null) {
    await env.DB.prepare(
      `DELETE FROM quota_snapshots
       WHERE account_key = ?
         AND id NOT IN (
           SELECT id FROM quota_snapshots
           WHERE account_key = ?
           ORDER BY captured_at DESC, id DESC
           LIMIT ${MAX_SNAPSHOTS_FALLBACK}
         )`,
    )
      .bind(accountKey, accountKey)
      .run();
  }
}

async function handleReport(request: Request, env: DbEnv): Promise<Response> {
  let payload: Record<string, unknown>;
  try {
    payload = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  if (!payload || typeof payload !== "object") {
    return json({ error: "invalid_json" }, 400);
  }

  const identity = parseMemberIdentity(
    payload.memberId,
    payload.memberName,
    payload.deviceId,
    payload.deviceName,
  );
  const memberId = identity.memberId;
  const accountKey = normalizeKey(payload.accountKey);
  if (!memberId || !accountKey) {
    return json({ error: "memberId_and_accountKey_required" }, 400);
  }
  const memberName = identity.memberName;
  const deviceId = identity.deviceId;
  const deviceName = identity.deviceName;
  const now = nowSeconds();
  const rawSlices = Array.isArray(payload.slices)
    ? payload.slices.slice(0, MAX_SLICES_PER_REPORT)
    : [];
  const incomingTiers =
    payload.quotaSnapshot &&
    typeof payload.quotaSnapshot === "object" &&
    !Array.isArray(payload.quotaSnapshot)
      ? sanitizeQuotaTiers(
          (payload.quotaSnapshot as Record<string, unknown>).tiers,
        )
      : [];
  const latestBeforeReport = incomingTiers.length
    ? null
    : await loadLatestQuota(env, accountKey);
  const cycleCutoff = currentCycleCutoffForAccount(
    incomingTiers.length ? incomingTiers : latestBeforeReport?.tiers,
  );
  const statements = rawSlices
    .map((slice) =>
      sanitizeSlice(
        slice,
        memberId,
        memberName,
        accountKey,
        deviceId,
        deviceName,
        now,
      ),
    )
    .filter((slice): slice is UsageSliceInput => !!slice)
    .filter((slice) => cycleCutoff === null || slice.lastSeenAt >= cycleCutoff)
    .map((slice) => upsertSliceStatement(env, slice, now));
  const hourlyStatements = (
    Array.isArray(payload.hourlyBuckets)
      ? payload.hourlyBuckets.slice(0, MAX_HOURLY_PER_REPORT)
      : []
  )
    .map((bucket) =>
      sanitizeHourlyBucket(
        bucket,
        memberId,
        memberName,
        accountKey,
        deviceId,
        deviceName,
        now,
      ),
    )
    .filter((bucket): bucket is HourlyBucketInput => !!bucket)
    .filter(
      (bucket) =>
        cycleCutoff === null || bucket.bucketStart + 3600 > cycleCutoff,
    )
    .map((bucket) => upsertHourlyStatement(env, bucket, now));
  if (hourlyStatements.length > 0) {
    await env.DB.batch(hourlyStatements);
  }
  if (statements.length > 0) {
    await env.DB.batch(statements);
  }
  await storeQuotaSnapshot(
    env,
    memberId,
    memberName,
    accountKey,
    deviceId,
    deviceName,
    payload.quotaSnapshot,
    cycleCutoff,
  );
  if (cycleCutoff !== null) {
    await pruneExpiredCycleData(env, accountKey, cycleCutoff);
  }

  const [todaySummary, weeklySummary, currentWeekSummary] = await Promise.all([
    buildSummary(env, "all", "today", memberId, "all"),
    buildSummary(env, "all", "7d", memberId, "all"),
    buildSummary(env, "all", "current_week", memberId, "all"),
  ]);
  return json({
    ok: true,
    acceptedSlices: statements.length,
    acceptedHourlyBuckets: hourlyStatements.length,
    todaySummary,
    weeklySummary,
    currentWeekSummary,
  });
}

function numberValue(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function totalsFromRow(row: Record<string, unknown> | undefined): FamilyTotals {
  const source = row || {};
  const totals = {
    requestCount: numberValue(source.request_count),
    inputTokens: numberValue(source.input_tokens),
    outputTokens: numberValue(source.output_tokens),
    cacheReadTokens: numberValue(source.cache_read_tokens),
    cacheCreationTokens: numberValue(source.cache_creation_tokens),
    totalTokens: 0,
    totalCostUsd: numberValue(source.total_cost_usd),
    quotaDelta5hPct: numberValue(source.quota_delta_5h_pct),
    quotaDeltaWeeklyPct: numberValue(source.quota_delta_weekly_pct),
  };
  totals.totalTokens = totalTokensOf(totals);
  return totals;
}

function usageWhere(
  accountKey: string,
  minDateUtc: string | null,
  minLastSeenAt: number | null = null,
): { clause: string; params: Array<string | number> } {
  const conditions: string[] = [];
  const params: Array<string | number> = [];
  if (accountKey !== "all") {
    conditions.push("account_key = ?");
    params.push(accountKey);
  }
  if (minLastSeenAt !== null) {
    conditions.push("last_seen_at >= ?");
    params.push(minLastSeenAt);
  } else if (minDateUtc) {
    conditions.push("date_utc >= ?");
    params.push(minDateUtc);
  }
  return {
    clause: conditions.length ? "WHERE " + conditions.join(" AND ") : "",
    params,
  };
}

function mergeQuotaDeltas(encoded: unknown): Record<string, number> {
  const merged: Record<string, number> = {};
  if (typeof encoded !== "string") return merged;
  for (const part of encoded.split("\u001f")) {
    if (!part) continue;
    try {
      const parsed = JSON.parse(part) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        continue;
      for (const [key, value] of Object.entries(parsed)) {
        const numeric = Number(value);
        if (key && Number.isFinite(numeric) && numeric >= 0) {
          merged[key] = (merged[key] || 0) + numeric;
        }
      }
    } catch {
      // Individual malformed slices should not hide the rest of the session.
    }
  }
  return merged;
}

function weeklyWindowForTier(
  tier: QuotaTierInput,
): { windowStart: number; windowEnd: number } | null {
  if (!tier.resetsAt) return null;
  const parsed = Date.parse(tier.resetsAt);
  if (!Number.isFinite(parsed)) return null;
  const windowEnd = Math.floor(parsed / 1000);
  return { windowStart: windowEnd - 7 * 86400, windowEnd };
}

function isThirdPartyTier(tierName: string): boolean {
  return /third_party|claude|gpt/.test(tierName);
}

function tierBucket(tierName: string): "gemini" | "third_party" {
  return isThirdPartyTier(tierName) ? "third_party" : "gemini";
}

function primaryStatsWindow(
  tiers: QuotaTierInput[],
): { windowStart: number; windowEnd: number } | null {
  const windows = tiers
    .filter((tier) => tier.name.endsWith("_weekly"))
    .map((tier) => ({ tier, window: weeklyWindowForTier(tier) }))
    .filter(
      (
        entry,
      ): entry is {
        tier: QuotaTierInput;
        window: { windowStart: number; windowEnd: number };
      } => entry.window !== null,
    );
  const geminiPrimary = windows.find(
    (entry) => entry.tier.name === "agy_gemini_weekly",
  );
  if (geminiPrimary) return geminiPrimary.window;
  const byWindowStart = (
    left: {
      window: { windowStart: number; windowEnd: number };
    },
    right: {
      window: { windowStart: number; windowEnd: number };
    },
  ) => left.window.windowStart - right.window.windowStart;
  const geminiWindows = windows
    .filter((entry) => tierBucket(entry.tier.name) === "gemini")
    .sort(byWindowStart);
  if (geminiWindows.length > 0) return geminiWindows[0].window;
  const sortedWindows = windows.slice().sort(byWindowStart);
  return sortedWindows.length > 0 ? sortedWindows[0].window : null;
}

function shareRowsForTierWindow(
  rows: UsageShareRow[],
  tierName: string,
  windowStart: number,
  windowEnd: number,
): UsageShareRow[] {
  const rowsInWindow = rows.filter(
    (row) => row.lastSeenAt >= windowStart && row.lastSeenAt < windowEnd,
  );
  const bucket = tierBucket(tierName);
  const bucketRows = rowsInWindow.filter(
    (row) => modelBucket(row.model) === bucket,
  );
  const unknownRows = rowsInWindow.filter(
    (row) => modelBucket(row.model) === "unknown",
  );
  return bucketRows.length > 0 ? bucketRows : unknownRows;
}

function modelBucket(model: string): "gemini" | "third_party" | "unknown" {
  const normalized = model.trim().toLowerCase();
  if (!normalized || normalized === "unknown") return "unknown";
  if (normalized.startsWith("gemini") || normalized.startsWith("orchestrator"))
    return "gemini";
  return "third_party";
}

function parseModelsJson(value: unknown): string[] {
  if (typeof value !== "string") return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function sortTimelineMembers(
  members: Map<string, TimelineMemberUsage>,
): TimelineMemberUsage[] {
  return Array.from(members.values()).sort(
    (left, right) =>
      right.totalCostUsd - left.totalCostUsd ||
      right.totalTokens - left.totalTokens,
  );
}

function timelineFromActivity(
  rows: UsageActivityRow[],
): SummaryTimelineBucket[] {
  const buckets = new Map<
    number,
    SummaryTimelineBucket & { memberMap: Map<string, TimelineMemberUsage> }
  >();
  for (const row of rows) {
    let bucket = buckets.get(row.bucketStart);
    if (!bucket) {
      bucket = {
        bucketStart: row.bucketStart,
        bucketEnd: row.bucketStart + 3600,
        requestCount: 0,
        totalTokens: 0,
        totalCostUsd: 0,
        members: [],
        source: row.source,
        memberMap: new Map(),
      };
      buckets.set(row.bucketStart, bucket);
    }
    if (row.source === "hourly") bucket.source = "hourly";
    const tokens = totalTokensOf(row);
    bucket.requestCount += row.requestCount;
    bucket.totalTokens += tokens;
    bucket.totalCostUsd += row.totalCostUsd;
    let member = bucket.memberMap.get(row.memberId);
    if (!member) {
      member = {
        memberId: row.memberId,
        memberName: row.memberName,
        requestCount: 0,
        totalTokens: 0,
        totalCostUsd: 0,
        sessionCount: 0,
        models: [],
      };
      bucket.memberMap.set(row.memberId, member);
    }
    member.memberName = row.memberName || member.memberName;
    member.requestCount += row.requestCount;
    member.totalTokens += tokens;
    member.totalCostUsd += row.totalCostUsd;
    member.sessionCount += row.sessionCount;
    member.models = Array.from(
      new Set([...member.models, ...row.models]),
    ).slice(0, 12);
  }
  return Array.from(buckets.values())
    .sort((left, right) => left.bucketStart - right.bucketStart)
    .slice(-MAX_TIMELINE_BUCKETS)
    .map(({ memberMap, ...bucket }) => ({
      ...bucket,
      members: sortTimelineMembers(memberMap),
    }));
}

async function loadTimelineActivity(
  env: DbEnv,
  effectiveAccountKey: string,
  tlMinBucket: number,
  tlMaxTs: number,
  useHourlyRange: boolean,
  windowStart: number | null,
  windowEnd: number | null,
  fallbackClause: string,
  fallbackParams: Array<string | number>,
  mergeMap: Map<string, MemberMergeRule>,
): Promise<{ rows: UsageActivityRow[]; timeline: SummaryTimelineBucket[] }> {
  const memberParams: string[] = [];
  let memberClause = "";
  if (effectiveAccountKey !== "all") {
    memberClause = "WHERE account_key = ?";
    memberParams.push(effectiveAccountKey);
  }
  const reportedRows = await env.DB.prepare(
    `SELECT DISTINCT member_id, device_id FROM usage_hourly ${memberClause}`,
  );
  const reportedResult = await (
    memberParams.length ? reportedRows.bind(...memberParams) : reportedRows
  ).all<Record<string, unknown>>();
  const hourlyReportedKeys = new Set(
    (reportedResult.results || []).map(
      (row) =>
        String(row.member_id || "") +
        "\u0000" +
        String(row.device_id || "default"),
    ),
  );

  const hourlyParams: Array<string | number> = [tlMinBucket, tlMaxTs];
  let hourlyClause = "WHERE bucket_start >= ? AND bucket_start < ?";
  if (effectiveAccountKey !== "all") {
    hourlyClause =
      "WHERE account_key = ? AND bucket_start >= ? AND bucket_start < ?";
    hourlyParams.unshift(effectiveAccountKey);
  }
  const hourlyRows = await env.DB.prepare(
    `SELECT bucket_start, member_id, device_id, MAX(device_name) AS device_name,
       MAX(member_name) AS member_name,
       COALESCE(SUM(request_count), 0) AS request_count,
       COALESCE(SUM(input_tokens), 0) AS input_tokens,
       COALESCE(SUM(output_tokens), 0) AS output_tokens,
       COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
       COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
       COALESCE(SUM(total_cost_usd), 0) AS total_cost_usd,
       COALESCE(SUM(session_count), 0) AS session_count,
       GROUP_CONCAT(models_json, char(31)) AS models_jsons,
       GROUP_CONCAT(DISTINCT account_key) AS account_keys
     FROM usage_hourly
     ${hourlyClause}
     GROUP BY bucket_start, member_id, device_id
     ORDER BY bucket_start ASC`,
  )
    .bind(...hourlyParams)
    .all<Record<string, unknown>>();
  const rows: UsageActivityRow[] = (hourlyRows.results || []).map((row) => {
    const sourceMemberId = String(row.member_id || "");
    const resolved = resolveMemberIdentity(
      sourceMemberId,
      String(row.member_name || sourceMemberId),
      mergeMap,
    );
    return {
      memberId: resolved.memberId,
      sourceMemberId,
      accountKey: String(row.account_keys || ""),
      memberName: resolved.memberName,
      deviceId: String(row.device_id || "default"),
      deviceName: String(row.device_name || ""),
      bucketStart: numberValue(row.bucket_start),
      requestCount: numberValue(row.request_count),
      inputTokens: numberValue(row.input_tokens),
      outputTokens: numberValue(row.output_tokens),
      cacheReadTokens: numberValue(row.cache_read_tokens),
      cacheCreationTokens: numberValue(row.cache_creation_tokens),
      totalCostUsd: numberValue(row.total_cost_usd),
      sessionCount: numberValue(row.session_count),
      models: Array.from(
        new Set(
          String(row.models_jsons || "")
            .split("\u001f")
            .flatMap((part) => parseModelsJson(part)),
        ),
      ).slice(0, 12),
      lastSeenAt: numberValue(row.bucket_start) + 3599,
      source: "hourly",
    };
  });

  let sliceClause = fallbackClause;
  let sliceParams = fallbackParams;
  if (useHourlyRange && windowStart !== null && windowEnd !== null) {
    const overlapConditions = ["last_seen_at >= ?", "first_seen_at <= ?"];
    sliceParams = [windowStart, windowEnd];
    if (effectiveAccountKey !== "all") {
      overlapConditions.unshift("account_key = ?");
      sliceParams.unshift(effectiveAccountKey);
    }
    sliceClause = "WHERE " + overlapConditions.join(" AND ");
  }
  const sliceRows = await env.DB.prepare(
    `SELECT member_id, member_name, account_key, device_id, device_name, model, request_count, input_tokens, output_tokens,
       cache_read_tokens, cache_creation_tokens, total_cost_usd, first_seen_at, last_seen_at
     FROM usage_slices
     ${sliceClause}`,
  )
    .bind(...sliceParams)
    .all<Record<string, unknown>>();
  for (const row of sliceRows.results || []) {
    const sourceMemberId = String(row.member_id || "");
    const deviceId = String(row.device_id || "default");
    if (
      !sourceMemberId ||
      hourlyReportedKeys.has(sourceMemberId + "\u0000" + deviceId)
    )
      continue;
    const lastSeenAt = numberValue(row.last_seen_at);
    const bucketStart = Math.floor(lastSeenAt / 3600) * 3600;
    if (bucketStart < tlMinBucket || bucketStart >= tlMaxTs) continue;
    const resolved = resolveMemberIdentity(
      sourceMemberId,
      String(row.member_name || sourceMemberId),
      mergeMap,
    );
    rows.push({
      memberId: resolved.memberId,
      sourceMemberId,
      accountKey: String(row.account_key || ""),
      memberName: resolved.memberName,
      deviceId,
      deviceName: String(row.device_name || ""),
      bucketStart,
      requestCount: numberValue(row.request_count),
      inputTokens: numberValue(row.input_tokens),
      outputTokens: numberValue(row.output_tokens),
      cacheReadTokens: numberValue(row.cache_read_tokens),
      cacheCreationTokens: numberValue(row.cache_creation_tokens),
      totalCostUsd: numberValue(row.total_cost_usd),
      sessionCount: 1,
      models: [String(row.model || "unknown")].filter(Boolean),
      lastSeenAt,
      source: "slices_fallback",
    });
  }
  rows.sort((left, right) => left.bucketStart - right.bucketStart);
  return { rows, timeline: timelineFromActivity(rows) };
}

function createSummaryMemberShell(
  memberId: string,
  memberName: string,
): SummaryMember {
  return {
    memberId,
    memberName,
    accountKeys: [],
    deviceCount: 0,
    devices: [],
    requestCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
    totalCostUsd: 0,
    costSharePct: 0,
    tokenSharePct: 0,
    quotaDelta5hPct: 0,
    quotaDeltaWeeklyPct: 0,
    sessionCount: 0,
    lastSeenAt: 0,
    weeklyQuotaTiers: [],
    maxWeeklyQuotaUsedPct: 0,
  };
}

function addDeviceUsage(
  member: SummaryMember,
  sourceMemberId: string,
  deviceId: string,
  deviceName: string,
  usage: {
    requestCount: number;
    totalTokens: number;
    totalCostUsd: number;
    sessionCount: number;
    lastSeenAt: number;
  },
): void {
  const normalizedDeviceId = deviceId || "default";
  const deviceKey = sourceMemberId + "\u0000" + normalizedDeviceId;
  let device = member.devices.find((entry) => entry.deviceKey === deviceKey);
  if (!device) {
    device = {
      deviceKey,
      sourceMemberId,
      deviceId: normalizedDeviceId,
      deviceName,
      requestCount: 0,
      totalTokens: 0,
      totalCostUsd: 0,
      sessionCount: 0,
      lastSeenAt: 0,
    };
    member.devices.push(device);
  }
  if (deviceName) device.deviceName = deviceName;
  device.requestCount += usage.requestCount;
  device.totalTokens += usage.totalTokens;
  device.totalCostUsd += usage.totalCostUsd;
  device.sessionCount += usage.sessionCount;
  device.lastSeenAt = Math.max(device.lastSeenAt, usage.lastSeenAt);
}

function finalizeMemberAggregation(
  familyTotal: FamilyTotals,
  members: SummaryMember[],
): void {
  familyTotal.totalTokens = totalTokensOf(familyTotal);
  for (const member of members) {
    member.totalTokens = totalTokensOf(member);
    member.devices.sort(
      (left, right) =>
        right.totalCostUsd - left.totalCostUsd ||
        right.totalTokens - left.totalTokens,
    );
    member.deviceCount = member.devices.length;
    member.costSharePct =
      familyTotal.totalCostUsd > 0
        ? (member.totalCostUsd / familyTotal.totalCostUsd) * 100
        : 0;
    member.tokenSharePct =
      familyTotal.totalTokens > 0
        ? (member.totalTokens / familyTotal.totalTokens) * 100
        : 0;
  }
  members.sort(
    (left, right) =>
      right.totalCostUsd - left.totalCostUsd ||
      right.totalTokens - left.totalTokens,
  );
}

function aggregateMembersFromActivity(rows: UsageActivityRow[]): {
  familyTotal: FamilyTotals;
  members: SummaryMember[];
} {
  const familyTotal: FamilyTotals = {
    requestCount: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
    totalCostUsd: 0,
    quotaDelta5hPct: 0,
    quotaDeltaWeeklyPct: 0,
  };
  const byMember = new Map<string, SummaryMember>();
  for (const row of rows) {
    familyTotal.requestCount += row.requestCount;
    familyTotal.inputTokens += row.inputTokens;
    familyTotal.outputTokens += row.outputTokens;
    familyTotal.cacheReadTokens += row.cacheReadTokens;
    familyTotal.cacheCreationTokens += row.cacheCreationTokens;
    familyTotal.totalCostUsd += row.totalCostUsd;
    let member = byMember.get(row.memberId);
    if (!member) {
      member = createSummaryMemberShell(row.memberId, row.memberName);
      byMember.set(row.memberId, member);
    }
    member.memberName = row.memberName || member.memberName;
    for (const accountKey of row.accountKey.split(",").filter(Boolean)) {
      if (!member.accountKeys.includes(accountKey))
        member.accountKeys.push(accountKey);
    }
    member.requestCount += row.requestCount;
    member.inputTokens += row.inputTokens;
    member.outputTokens += row.outputTokens;
    member.cacheReadTokens += row.cacheReadTokens;
    member.cacheCreationTokens += row.cacheCreationTokens;
    member.totalCostUsd += row.totalCostUsd;
    member.sessionCount += row.sessionCount;
    member.lastSeenAt = Math.max(member.lastSeenAt, row.lastSeenAt);
    addDeviceUsage(member, row.sourceMemberId, row.deviceId, row.deviceName, {
      requestCount: row.requestCount,
      totalTokens: totalTokensOf(row),
      totalCostUsd: row.totalCostUsd,
      sessionCount: row.sessionCount,
      lastSeenAt: row.lastSeenAt,
    });
  }
  const members = Array.from(byMember.values());
  finalizeMemberAggregation(familyTotal, members);
  return { familyTotal, members };
}

function parseSnapshotRow(
  row: Record<string, unknown> | null,
): { capturedAt: number; tiers: QuotaTierInput[] } | null {
  if (!row) return null;
  let tiers: QuotaTierInput[] = [];
  try {
    tiers = sanitizeQuotaTiers(JSON.parse(String(row.tiers_json || "[]")));
  } catch {
    tiers = [];
  }
  return { capturedAt: numberValue(row.captured_at), tiers };
}

async function loadSnapshotAt(
  env: DbEnv,
  effectiveAccountKey: string,
  whereTime: string,
  timeParams: number[],
  order: "ASC" | "DESC",
): Promise<{ capturedAt: number; tiers: QuotaTierInput[] } | null> {
  const params: Array<string | number> = [...timeParams];
  let accountClause = "";
  if (effectiveAccountKey !== "all") {
    accountClause =
      effectiveAccountKey && whereTime ? "account_key = ? AND " : "";
    params.unshift(effectiveAccountKey);
  }
  const statement = env.DB.prepare(
    `SELECT captured_at, tiers_json FROM quota_snapshots
     WHERE ${accountClause}${whereTime}
     ORDER BY captured_at ${order}, id ${order}
     LIMIT 1`,
  );
  return parseSnapshotRow(
    await statement.bind(...params).first<Record<string, unknown>>(),
  );
}

async function computeRangeQuotaDelta(
  env: DbEnv,
  effectiveAccountKey: string,
  windowStart: number,
  windowEnd: number,
): Promise<RangeQuotaDeltaTier[] | undefined> {
  let startSnap = await loadSnapshotAt(
    env,
    effectiveAccountKey,
    "captured_at >= ? AND captured_at <= ?",
    [windowStart, windowEnd],
    "ASC",
  );
  if (!startSnap || startSnap.capturedAt > windowStart + 900) {
    const before = await loadSnapshotAt(
      env,
      effectiveAccountKey,
      "captured_at < ? AND captured_at >= ?",
      [windowStart, windowStart - 7200],
      "DESC",
    );
    if (before) startSnap = before;
  }
  const endSnap = await loadSnapshotAt(
    env,
    effectiveAccountKey,
    "captured_at >= ? AND captured_at <= ?",
    [windowStart, windowEnd],
    "DESC",
  );
  if (!startSnap || !endSnap || endSnap.capturedAt <= startSnap.capturedAt)
    return undefined;
  const deltas: RangeQuotaDeltaTier[] = [];
  for (const endTier of endSnap.tiers) {
    const startTier = startSnap.tiers.find(
      (tier) =>
        tier.name === endTier.name &&
        (!tier.resetsAt ||
          !endTier.resetsAt ||
          tier.resetsAt === endTier.resetsAt),
    );
    if (!startTier) continue;
    const deltaPct = endTier.utilization - startTier.utilization;
    if (Math.abs(deltaPct) > 0.000001) {
      deltas.push({
        tierName: endTier.name,
        startUsedPct: startTier.utilization,
        endUsedPct: endTier.utilization,
        deltaPct,
        resetsAt: endTier.resetsAt,
      });
    }
  }
  return deltas.length ? deltas : undefined;
}

async function loadLatestQuota(
  env: DbEnv,
  effectiveAccountKey: string,
  mergeMap: Map<string, MemberMergeRule> = new Map(),
): Promise<LatestQuota | null> {
  const quotaParams: string[] = [];
  let quotaClause = "";
  if (effectiveAccountKey !== "all") {
    quotaClause = "WHERE account_key = ?";
    quotaParams.push(effectiveAccountKey);
  }
  const quotaStatement = env.DB.prepare(
    `SELECT account_key, member_id, member_name, device_id, device_name, tiers_json, min_remaining_pct, captured_at
     FROM quota_snapshots
     ${quotaClause}
     ORDER BY captured_at DESC, id DESC
     LIMIT 1`,
  );
  const quotaRow = await (
    quotaParams.length ? quotaStatement.bind(...quotaParams) : quotaStatement
  ).first<Record<string, unknown>>();
  if (!quotaRow) return null;
  let tiers: QuotaTierInput[] = [];
  try {
    tiers = sanitizeQuotaTiers(JSON.parse(String(quotaRow.tiers_json || "[]")));
  } catch {
    tiers = [];
  }
  const rawMemberId = String(quotaRow.member_id || "");
  const resolved = resolveMemberIdentity(
    rawMemberId,
    String(quotaRow.member_name || rawMemberId),
    mergeMap,
  );
  return {
    capturedAt: numberValue(quotaRow.captured_at),
    reportedBy: resolved.memberName,
    accountKey: String(quotaRow.account_key || ""),
    deviceId: String(quotaRow.device_id || "default"),
    deviceName: String(quotaRow.device_name || ""),
    minRemainingPct:
      quotaRow.min_remaining_pct === null ||
      quotaRow.min_remaining_pct === undefined
        ? null
        : numberValue(quotaRow.min_remaining_pct),
    tiers: tiers.map((tier) => ({
      name: tier.name,
      utilization: tier.utilization,
      remainingPct: tier.remainingPct,
      resetsAt: tier.resetsAt,
    })),
  };
}

async function buildSummary(
  env: DbEnv,
  requestedAccountKey: string,
  range: SummaryRange,
  memberId?: string,
  scope?: string,
  startAt?: number | null,
  endAt?: number | null,
): Promise<SummaryResponse> {
  const mergeRules = await loadMemberMerges(env);
  const mergeMap = memberMergeMap(mergeRules);
  const [accounts, rawMembers] = await Promise.all([
    listAccounts(env),
    loadRawMembers(env),
  ]);
  const accountKey = requestedAccountKey || "all";
  const effectiveAccountKey = accountKey || "all";
  const latestQuota = await loadLatestQuota(env, effectiveAccountKey, mergeMap);
  const now = nowSeconds();
  let minDateUtc = rangeStart(range);
  let minLastSeenAt: number | null = null;
  let windowStart: number | null = null;
  let windowEnd: number | null = null;
  let useHourlyRange = false;
  if (range === "current_week") {
    const primaryWindow = primaryStatsWindow(latestQuota?.tiers || []);
    if (primaryWindow) {
      windowStart = primaryWindow.windowStart;
      windowEnd = primaryWindow.windowEnd;
      minLastSeenAt = windowStart;
      minDateUtc = null;
    } else {
      minDateUtc = utcDateDaysAgo(6);
    }
  }
  const validStartAt =
    startAt !== null &&
    startAt !== undefined &&
    Number.isFinite(startAt) &&
    startAt >= 1_500_000_000
      ? Math.floor(startAt)
      : null;
  const validEndAt =
    endAt !== null &&
    endAt !== undefined &&
    Number.isFinite(endAt) &&
    endAt >= 1_500_000_000
      ? Math.floor(endAt)
      : null;
  if (range === "custom" || (validStartAt !== null && validEndAt !== null)) {
    range = "custom";
    if (validStartAt !== null && validEndAt !== null) {
      windowStart = Math.min(validStartAt, validEndAt);
      windowEnd = Math.max(validStartAt, validEndAt);
    } else {
      windowStart = now - 24 * 3600;
      windowEnd = now;
    }
    useHourlyRange = true;
    minDateUtc = null;
    minLastSeenAt = null;
  } else if (range === "1h" || range === "5h" || range === "24h") {
    const hours = range === "1h" ? 1 : range === "5h" ? 5 : 24;
    windowStart = now - hours * 3600;
    windowEnd = now;
    useHourlyRange = true;
    minDateUtc = null;
    minLastSeenAt = null;
  }

  const { clause, params } = usageWhere(
    effectiveAccountKey,
    minDateUtc,
    minLastSeenAt,
  );
  const bind = (sql: string) => {
    const statement = env.DB.prepare(sql);
    return params.length ? statement.bind(...params) : statement;
  };

  const totalsRow = await bind(
    `SELECT
       COALESCE(SUM(request_count), 0) AS request_count,
       COALESCE(SUM(input_tokens), 0) AS input_tokens,
       COALESCE(SUM(output_tokens), 0) AS output_tokens,
       COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
       COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
       COALESCE(SUM(total_cost_usd), 0) AS total_cost_usd,
       COALESCE(SUM(quota_delta_5h_pct), 0) AS quota_delta_5h_pct,
       COALESCE(SUM(quota_delta_weekly_pct), 0) AS quota_delta_weekly_pct
     FROM usage_slices
     ${clause}`,
  ).first<Record<string, unknown>>();
  let familyTotal = totalsFromRow(totalsRow || undefined);

  const memberRows = await bind(
    `SELECT
       member_id,
       device_id,
       MAX(device_name) AS device_name,
       MAX(member_name) AS member_name,
       GROUP_CONCAT(DISTINCT account_key) AS account_keys,
       COALESCE(SUM(request_count), 0) AS request_count,
       COALESCE(SUM(input_tokens), 0) AS input_tokens,
       COALESCE(SUM(output_tokens), 0) AS output_tokens,
       COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
       COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
       COALESCE(SUM(total_cost_usd), 0) AS total_cost_usd,
       COALESCE(SUM(quota_delta_5h_pct), 0) AS quota_delta_5h_pct,
       COALESCE(SUM(quota_delta_weekly_pct), 0) AS quota_delta_weekly_pct,
       COUNT(DISTINCT session_id) AS session_count,
       COALESCE(MAX(last_seen_at), 0) AS last_seen_at
     FROM usage_slices
     ${clause}
     GROUP BY member_id, device_id
     ORDER BY total_cost_usd DESC`,
  ).all<Record<string, unknown>>();

  const membersByCanonical = new Map<string, SummaryMember>();
  for (const row of memberRows.results || []) {
    const sourceMemberId = String(row.member_id || "");
    const resolved = resolveMemberIdentity(
      sourceMemberId,
      String(row.member_name || sourceMemberId),
      mergeMap,
    );
    let member = membersByCanonical.get(resolved.memberId);
    if (!member) {
      member = createSummaryMemberShell(resolved.memberId, resolved.memberName);
      membersByCanonical.set(resolved.memberId, member);
    }
    const totals = totalsFromRow(row);
    member.memberName = resolved.memberName || member.memberName;
    for (const key of String(row.account_keys || "")
      .split(",")
      .filter(Boolean)) {
      if (!member.accountKeys.includes(key)) member.accountKeys.push(key);
    }
    member.requestCount += totals.requestCount;
    member.inputTokens += totals.inputTokens;
    member.outputTokens += totals.outputTokens;
    member.cacheReadTokens += totals.cacheReadTokens;
    member.cacheCreationTokens += totals.cacheCreationTokens;
    member.totalCostUsd += totals.totalCostUsd;
    member.quotaDelta5hPct += totals.quotaDelta5hPct;
    member.quotaDeltaWeeklyPct += totals.quotaDeltaWeeklyPct;
    member.sessionCount += numberValue(row.session_count);
    member.lastSeenAt = Math.max(
      member.lastSeenAt,
      numberValue(row.last_seen_at),
    );
    addDeviceUsage(
      member,
      sourceMemberId,
      String(row.device_id || "default"),
      String(row.device_name || ""),
      {
        requestCount: totals.requestCount,
        totalTokens: totals.totalTokens,
        totalCostUsd: totals.totalCostUsd,
        sessionCount: numberValue(row.session_count),
        lastSeenAt: numberValue(row.last_seen_at),
      },
    );
  }
  let members = Array.from(membersByCanonical.values());
  finalizeMemberAggregation(familyTotal, members);

  let tlMinBucket: number;
  let tlMaxTs: number;
  if (useHourlyRange && windowStart !== null && windowEnd !== null) {
    tlMinBucket = Math.floor(windowStart / 3600) * 3600;
    tlMaxTs = windowEnd > windowStart ? windowEnd : tlMinBucket + 3600;
  } else if (range === "current_week" && windowStart !== null) {
    tlMinBucket = Math.floor(windowStart / 3600) * 3600;
    tlMaxTs = windowEnd ?? now + 3600;
  } else if (minDateUtc) {
    tlMinBucket = Math.floor(Date.parse(minDateUtc + "T00:00:00Z") / 1000);
    tlMaxTs = now + 3600;
  } else {
    tlMinBucket = now - 30 * 86400;
    tlMaxTs = now + 3600;
  }
  const { rows: activityRows, timeline } = await loadTimelineActivity(
    env,
    effectiveAccountKey,
    tlMinBucket,
    tlMaxTs,
    useHourlyRange,
    windowStart,
    windowEnd,
    clause,
    params,
    mergeMap,
  );
  if (useHourlyRange) {
    const aggregated = aggregateMembersFromActivity(activityRows);
    familyTotal = aggregated.familyTotal;
    members = aggregated.members;
  }

  const weeklyTiers = (latestQuota?.tiers || []).filter((tier) =>
    tier.name.endsWith("_weekly"),
  );
  let earliestSnapshotForOverview: {
    capturedAt: number;
    tiers: QuotaTierInput[];
  } | null = null;
  const ultraOverview: UltraOverview = {
    activeMemberCount: members.length,
    reportedAccountCount: accounts.length,
    latestReportedBy: latestQuota?.reportedBy || null,
    latestReportedAt: latestQuota?.capturedAt || null,
    latestReportedAccount: latestQuota?.accountKey || null,
    cycleTiers: [],
  };
  if (weeklyTiers.length > 0) {
    const tierWindows = weeklyTiers.map((tier) => {
      const parsed = weeklyWindowForTier(tier);
      const fallbackEnd = now;
      const windowEnd = parsed?.windowEnd ?? fallbackEnd;
      const windowStart = parsed?.windowStart ?? windowEnd - 7 * 86400;
      return { tier, windowStart, windowEnd };
    });
    const minimumWindowStart = Math.min(
      ...tierWindows.map((entry) => entry.windowStart),
    );
    const weeklyParams: Array<string | number> = [minimumWindowStart];
    let weeklyClause = "WHERE last_seen_at >= ?";
    if (effectiveAccountKey !== "all") {
      weeklyClause = "WHERE account_key = ? AND last_seen_at >= ?";
      weeklyParams.unshift(effectiveAccountKey);
    }
    const weeklyRows = await env.DB.prepare(
      `SELECT member_id, member_name, model, total_cost_usd,
         input_tokens + output_tokens + cache_read_tokens + cache_creation_tokens AS tokens,
         last_seen_at
       FROM usage_slices
       ${weeklyClause}`,
    )
      .bind(...weeklyParams)
      .all<Record<string, unknown>>();
    const rows: UsageShareRow[] = (weeklyRows.results || []).map((row) => {
      const rawMemberId = String(row.member_id || "");
      const resolved = resolveMemberIdentity(
        rawMemberId,
        String(row.member_name || rawMemberId),
        mergeMap,
      );
      return {
        memberId: resolved.memberId,
        memberName: resolved.memberName,
        model: String(row.model || "unknown"),
        cost: numberValue(row.total_cost_usd),
        tokens: numberValue(row.tokens),
        lastSeenAt: numberValue(row.last_seen_at),
      };
    });

    const earliestParams: string[] = [];
    let earliestClause = "";
    if (effectiveAccountKey !== "all") {
      earliestClause = "WHERE account_key = ?";
      earliestParams.push(effectiveAccountKey);
    }
    const earliestStatement = env.DB.prepare(
      `SELECT captured_at, tiers_json
       FROM quota_snapshots
       ${earliestClause}
       ORDER BY captured_at ASC, id ASC
       LIMIT 1`,
    );
    const earliestRow = await (
      earliestParams.length
        ? earliestStatement.bind(...earliestParams)
        : earliestStatement
    ).first<Record<string, unknown>>();
    let earliestSnapshot: {
      capturedAt: number;
      tiers: QuotaTierInput[];
    } | null = null;
    if (earliestRow) {
      let earliestTiers: QuotaTierInput[] = [];
      try {
        earliestTiers = sanitizeQuotaTiers(
          JSON.parse(String(earliestRow.tiers_json || "[]")),
        );
      } catch {
        earliestTiers = [];
      }
      earliestSnapshot = {
        capturedAt: numberValue(earliestRow.captured_at),
        tiers: earliestTiers,
      };
      earliestSnapshotForOverview = earliestSnapshot;
    }

    const tierShares = tierWindows.map(
      ({ tier, windowStart: tierWindowStart, windowEnd: tierWindowEnd }) => ({
        tier,
        windowStart: tierWindowStart,
        windowEnd: tierWindowEnd,
        shareRows: shareRowsForTierWindow(
          rows,
          tier.name,
          tierWindowStart,
          tierWindowEnd,
        ),
      }),
    );
    if (range === "current_week") {
      const shellIds = new Set(members.map((member) => member.memberId));
      for (const { shareRows } of tierShares) {
        for (const row of shareRows) {
          if (shellIds.has(row.memberId)) continue;
          shellIds.add(row.memberId);
          members.push(createSummaryMemberShell(row.memberId, row.memberName));
        }
      }
    }

    for (const {
      tier,
      windowStart: tierWindowStart,
      shareRows,
    } of tierShares) {
      const totalCost = shareRows.reduce((sum, row) => sum + row.cost, 0);
      const totalTokens = shareRows.reduce((sum, row) => sum + row.tokens, 0);
      for (const member of members) {
        const mine = shareRows.filter(
          (row) => row.memberId === member.memberId,
        );
        const memberCost = mine.reduce((sum, row) => sum + row.cost, 0);
        const memberTokens = mine.reduce((sum, row) => sum + row.tokens, 0);
        const share =
          totalCost > 0
            ? memberCost / totalCost
            : totalTokens > 0
              ? memberTokens / totalTokens
              : 0;
        const trackingBeforeWindow =
          earliestSnapshot !== null &&
          earliestSnapshot.capturedAt < tierWindowStart;
        const earliestMatchingTier = trackingBeforeWindow
          ? null
          : earliestSnapshot?.tiers.find(
              (candidate) =>
                candidate.name === tier.name &&
                (!candidate.resetsAt ||
                  !tier.resetsAt ||
                  candidate.resetsAt === tier.resetsAt),
            );
        const baselineUsedPct = trackingBeforeWindow
          ? 0
          : (earliestMatchingTier?.utilization ?? 0);
        const trackedUsedPct = clampPct(
          Math.max(0, tier.utilization - baselineUsedPct),
        );
        member.weeklyQuotaTiers.push({
          tierName: tier.name,
          accountUsedPct: tier.utilization,
          baselineUsedPct,
          trackedUsedPct,
          memberUsedPct: clampPct(trackedUsedPct * share),
          memberSharePct: share * 100,
          resetsAt: tier.resetsAt,
          windowStart: tierWindowStart,
        });
      }
    }
    for (const member of members) {
      member.maxWeeklyQuotaUsedPct = Math.max(
        0,
        ...member.weeklyQuotaTiers.map((tier) => tier.memberUsedPct),
      );
    }
    ultraOverview.cycleTiers = tierWindows.map(
      ({ tier, windowStart: tierWindowStart, windowEnd: tierWindowEnd }) => {
        const trackingBeforeWindow =
          earliestSnapshotForOverview !== null &&
          earliestSnapshotForOverview.capturedAt < tierWindowStart;
        const earliestMatchingTier = trackingBeforeWindow
          ? null
          : earliestSnapshotForOverview?.tiers.find(
              (candidate) =>
                candidate.name === tier.name &&
                (!candidate.resetsAt ||
                  !tier.resetsAt ||
                  candidate.resetsAt === tier.resetsAt),
            );
        const baselineUsedPct = trackingBeforeWindow
          ? 0
          : (earliestMatchingTier?.utilization ?? 0);
        return {
          tierName: tier.name,
          accountUsedPct: tier.utilization,
          remainingPct: tier.remainingPct,
          baselineUsedPct,
          trackedUsedPct: clampPct(
            Math.max(0, tier.utilization - baselineUsedPct),
          ),
          resetsAt: tier.resetsAt,
          windowStart: tierWindowStart,
          windowEnd: tierWindowEnd,
        };
      },
    );
  }

  const normalizedInputMemberId = normalizeKey(memberId);
  const normalizedMemberId = normalizedInputMemberId
    ? resolveMemberIdentity(
        normalizedInputMemberId,
        normalizedInputMemberId,
        mergeMap,
      ).memberId
    : "";
  const myUsage = normalizedMemberId
    ? members.find((member) => member.memberId === normalizedMemberId) || null
    : null;

  const sessionParams: Array<string | number> = [];
  const sessionConditions: string[] = [];
  if (effectiveAccountKey !== "all") {
    sessionConditions.push("account_key = ?");
    sessionParams.push(effectiveAccountKey);
  }
  if (useHourlyRange && windowStart !== null && windowEnd !== null) {
    sessionConditions.push("last_seen_at >= ?", "first_seen_at <= ?");
    sessionParams.push(windowStart, windowEnd);
  } else if (minLastSeenAt !== null) {
    sessionConditions.push("last_seen_at >= ?");
    sessionParams.push(minLastSeenAt);
  } else if (minDateUtc) {
    sessionConditions.push("date_utc >= ?");
    sessionParams.push(minDateUtc);
  }
  const scopeAll = scope === "all" || !normalizedMemberId;
  const sessionClause = sessionConditions.length
    ? "WHERE " + sessionConditions.join(" AND ")
    : "";
  const sessionStatement = env.DB.prepare(
    `SELECT
       member_id,
       device_id,
       MAX(device_name) AS device_name,
       MAX(member_name) AS member_name,
       session_id,
       MAX(model) AS model,
       COALESCE(SUM(request_count), 0) AS request_count,
       COALESCE(SUM(input_tokens), 0) AS input_tokens,
       COALESCE(SUM(output_tokens), 0) AS output_tokens,
       COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
       COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
       COALESCE(SUM(total_cost_usd), 0) AS total_cost_usd,
       COALESCE(SUM(quota_delta_5h_pct), 0) AS quota_delta_5h_pct,
       COALESCE(SUM(quota_delta_weekly_pct), 0) AS quota_delta_weekly_pct,
       GROUP_CONCAT(quota_deltas_json, char(31)) AS quota_deltas_jsons,
       COALESCE(MAX(last_seen_at), 0) AS last_seen_at
     FROM usage_slices
     ${sessionClause}
     GROUP BY member_id, device_id, session_id
     ORDER BY last_seen_at DESC`,
  );
  const sessionRows = await (
    sessionParams.length
      ? sessionStatement.bind(...sessionParams)
      : sessionStatement
  ).all<Record<string, unknown>>();

  const sessions: SummarySession[] = (sessionRows.results || [])
    .map((row) => {
      const inputTokens = numberValue(row.input_tokens);
      const outputTokens = numberValue(row.output_tokens);
      const cacheReadTokens = numberValue(row.cache_read_tokens);
      const cacheCreationTokens = numberValue(row.cache_creation_tokens);
      const sourceMemberId = String(row.member_id || "");
      const resolved = resolveMemberIdentity(
        sourceMemberId,
        String(row.member_name || sourceMemberId),
        mergeMap,
      );
      return {
        sessionId: String(row.session_id || ""),
        memberId: resolved.memberId,
        memberName: resolved.memberName,
        sourceMemberId,
        deviceId: String(row.device_id || "default"),
        deviceName: String(row.device_name || ""),
        model: String(row.model || "unknown"),
        requestCount: numberValue(row.request_count),
        totalTokens:
          inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens,
        totalCostUsd: numberValue(row.total_cost_usd),
        quotaDelta5hPct: numberValue(row.quota_delta_5h_pct),
        quotaDeltaWeeklyPct: numberValue(row.quota_delta_weekly_pct),
        quotaDeltas: mergeQuotaDeltas(row.quota_deltas_jsons),
        lastSeenAt: numberValue(row.last_seen_at),
      };
    })
    .filter((session) => scopeAll || session.memberId === normalizedMemberId)
    .slice(0, 50);

  const rangeQuotaDelta =
    useHourlyRange && windowStart !== null && windowEnd !== null
      ? await computeRangeQuotaDelta(
          env,
          effectiveAccountKey,
          windowStart,
          windowEnd,
        )
      : undefined;

  return {
    familyName: familyName(env),
    windowStart,
    windowEnd,
    accountKey: effectiveAccountKey,
    accounts,
    range,
    generatedAt: nowSeconds(),
    familyTotal,
    members,
    myUsage,
    sessions,
    latestQuota,
    timeline,
    rangeQuotaDelta,
    ultraOverview,
    merges: mergeRules,
    rawMembers,
  };
}

async function handleSummary(request: Request, env: DbEnv): Promise<Response> {
  const url = new URL(request.url);
  const range = validRange(url.searchParams.get("range"));
  const rawAccount = url.searchParams.get("accountKey");
  const accountKey =
    rawAccount === "all" ? "all" : normalizeKey(rawAccount || "");
  const memberId = normalizeKey(url.searchParams.get("memberId") || "");
  const scope = url.searchParams.get("scope") || "";
  const parseUnixParam = (name: string): number | null => {
    const raw = url.searchParams.get(name);
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.floor(value) : null;
  };
  const summary = await buildSummary(
    env,
    accountKey,
    range,
    memberId,
    scope,
    parseUnixParam("startAt"),
    parseUnixParam("endAt"),
  );
  return json(summary);
}

function normalizeMergeMemberId(value: unknown): string {
  return parseMemberIdentity(value, value).memberId;
}

function mergeRuleCreatesCycle(
  rules: MemberMergeRule[],
  sourceMemberId: string,
  targetMemberId: string,
): boolean {
  const map = memberMergeMap(rules);
  let cursor = targetMemberId;
  const seen = new Set<string>([sourceMemberId]);
  for (let hop = 0; hop < 16; hop += 1) {
    if (cursor === sourceMemberId) return true;
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    const next = map.get(cursor);
    if (!next) return false;
    cursor = next.targetMemberId;
  }
  return true;
}

async function mergeStateResponse(env: DbEnv): Promise<{
  merges: MemberMergeRule[];
  rawMembers: string[];
}> {
  const [merges, rawMembers] = await Promise.all([
    loadMemberMerges(env),
    loadRawMembers(env),
  ]);
  return { merges, rawMembers };
}

async function handleMerges(request: Request, env: DbEnv): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "GET") {
    return json(await mergeStateResponse(env));
  }
  if (request.method === "POST") {
    let payload: Record<string, unknown>;
    try {
      payload = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    const sourceMemberId = normalizeMergeMemberId(payload.sourceMemberId);
    const targetMemberId = normalizeMergeMemberId(payload.targetMemberId);
    const targetMemberName = cleanText(
      payload.targetMemberName,
      targetMemberId,
      120,
    );
    if (!sourceMemberId || !targetMemberId) {
      return json({ error: "sourceMemberId_and_targetMemberId_required" }, 400);
    }
    if (sourceMemberId === targetMemberId) {
      return json({ error: "merge_source_equals_target" }, 400);
    }
    const existing = await loadMemberMerges(env);
    if (mergeRuleCreatesCycle(existing, sourceMemberId, targetMemberId)) {
      return json({ error: "merge_cycle_detected" }, 400);
    }
    await env.DB.prepare(
      `INSERT INTO member_merges (source_member_id, target_member_id, target_member_name, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(source_member_id) DO UPDATE SET
         target_member_id = excluded.target_member_id,
         target_member_name = excluded.target_member_name,
         updated_at = excluded.updated_at`,
    )
      .bind(sourceMemberId, targetMemberId, targetMemberName, nowSeconds())
      .run();
    return json({ ok: true, ...(await mergeStateResponse(env)) });
  }
  if (request.method === "DELETE") {
    let sourceRaw = url.searchParams.get("sourceMemberId") || "";
    if (!sourceRaw) {
      try {
        const payload = (await request.json()) as Record<string, unknown>;
        sourceRaw = String(payload.sourceMemberId || "");
      } catch {
        sourceRaw = "";
      }
    }
    const sourceMemberId = normalizeMergeMemberId(sourceRaw);
    if (!sourceMemberId) return json({ error: "sourceMemberId_required" }, 400);
    await env.DB.prepare("DELETE FROM member_merges WHERE source_member_id = ?")
      .bind(sourceMemberId)
      .run();
    return json({ ok: true, ...(await mergeStateResponse(env)) });
  }
  return json({ error: "method_not_allowed" }, 405);
}

async function handleApi(request: Request, env: DbEnv): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (url.pathname === "/api/health" && request.method === "GET") {
    return json({ ok: true, familyName: familyName(env) });
  }
  if (!isAuthorized(request, env)) {
    return json({ error: "unauthorized" }, 401);
  }
  if (url.pathname === "/api/accounts" && request.method === "GET") {
    return json({ accounts: await listAccounts(env) });
  }
  if (url.pathname === "/api/report" && request.method === "POST") {
    return handleReport(request, env);
  }
  if (url.pathname === "/api/summary" && request.method === "GET") {
    return handleSummary(request, env);
  }
  if (url.pathname === "/api/merges") {
    return handleMerges(request, env);
  }
  return json({ error: "not_found" }, 404);
}

const HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Antigravity 家庭组用量</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f5f7fb;
      --panel: rgba(255, 255, 255, 0.9);
      --panel-border: rgba(20, 30, 55, 0.1);
      --text: #182033;
      --muted: #687086;
      --accent: #5268dc;
      --accent-soft: rgba(82, 104, 220, 0.12);
      --green: #18a058;
      --amber: #d99000;
      --red: #d64545;
      --shadow: 0 16px 50px rgba(25, 35, 70, 0.09);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #10131b;
        --panel: rgba(26, 30, 43, 0.9);
        --panel-border: rgba(255, 255, 255, 0.09);
        --text: #edf1f8;
        --muted: #9aa4b8;
        --accent: #8296ff;
        --accent-soft: rgba(130, 150, 255, 0.16);
        --shadow: 0 16px 50px rgba(0, 0, 0, 0.24);
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background:
        radial-gradient(circle at top left, rgba(82, 104, 220, 0.16), transparent 34rem),
        var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    }
    button, input, select { font: inherit; color: inherit; }
    .shell { width: min(1220px, calc(100% - 32px)); margin: 0 auto; padding: 28px 0 48px; }
    .hero { display: flex; justify-content: space-between; gap: 18px; align-items: flex-start; margin-bottom: 20px; }
    h1 { margin: 0 0 7px; font-size: clamp(26px, 4vw, 40px); letter-spacing: -0.04em; }
    h2 { margin: 0 0 14px; font-size: 18px; }
    .subtle { color: var(--muted); }
    .panel {
      background: var(--panel);
      border: 1px solid var(--panel-border);
      border-radius: 20px;
      box-shadow: var(--shadow);
      backdrop-filter: blur(16px);
    }
    .auth { padding: 14px; display: grid; grid-template-columns: minmax(190px, 1.2fr) minmax(150px, 0.8fr) auto auto auto; gap: 10px; align-items: center; margin-bottom: 18px; }
    input, select {
      width: 100%; border: 1px solid var(--panel-border); border-radius: 12px;
      background: transparent; padding: 10px 12px; outline: none;
    }
    input:focus, select:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
    button {
      border: 0; border-radius: 12px; padding: 10px 14px; cursor: pointer;
      background: var(--accent-soft); color: var(--accent); font-weight: 650; white-space: nowrap;
    }
    button.active, button.primary { background: var(--accent); color: white; }
    .range { display: flex; gap: 7px; flex-wrap: wrap; }
    .range button { padding: 9px 11px; }
    .toggle { display: flex; align-items: center; gap: 7px; color: var(--muted); white-space: nowrap; }
    .toggle input { width: auto; }
    #status { min-height: 22px; margin: 4px 0 16px; color: var(--muted); }
    #status.error { color: var(--red); }
    section { margin-top: 18px; }
    .quota-grid, .summary-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
    .card { padding: 17px; }
    .card .label { color: var(--muted); font-size: 13px; margin-bottom: 8px; }
    .card .value { font-size: 26px; font-weight: 760; letter-spacing: -0.03em; }
    .card .note { color: var(--muted); font-size: 12px; margin-top: 8px; }
    .meter { height: 8px; border-radius: 999px; overflow: hidden; background: var(--accent-soft); margin-top: 13px; }
    .meter > span { display: block; height: 100%; width: 0%; border-radius: inherit; background: var(--green); transition: width .3s ease; }
    .meter.amber > span { background: var(--amber); }
    .meter.red > span { background: var(--red); }
    .table-wrap { overflow-x: auto; padding: 7px; }
    table { width: 100%; border-collapse: collapse; min-width: 820px; }
    th, td { padding: 13px 12px; text-align: left; border-bottom: 1px solid var(--panel-border); }
    th { color: var(--muted); font-size: 12px; font-weight: 650; }
    tr:last-child td { border-bottom: 0; }
    td.numeric, th.numeric { text-align: right; }
    .member-name { font-weight: 700; }
    .mini-meter { width: 120px; height: 7px; border-radius: 999px; background: var(--accent-soft); overflow: hidden; }
    .mini-meter span { display: block; height: 100%; background: var(--accent); }
    .empty { padding: 28px; text-align: center; color: var(--muted); }
    .custom-range { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; padding: 12px; }
    .custom-range[hidden] { display: none; }
    .custom-range input { min-width: 205px; }
    .custom-presets { display: flex; flex-wrap: wrap; gap: 7px; width: 100%; }
    .custom-presets button { border: 1px solid var(--panel-border); background: transparent; color: var(--text); border-radius: 999px; padding: 6px 10px; cursor: pointer; }
    .custom-presets button:hover { border-color: var(--accent); color: var(--accent); }
    .timeline-legend { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .legend-pill, .member-pill { display: inline-flex; align-items: center; gap: 5px; border-radius: 999px; background: var(--accent-soft); padding: 4px 8px; font-size: 12px; }
    .timeline-row { display: grid; grid-template-columns: 150px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 10px 0; border-top: 1px solid var(--panel-border); }
    .timeline-row:first-child { border-top: 0; }
    .timeline-hour { color: var(--accent); cursor: pointer; font-weight: 700; }
    .timeline-hour:hover { text-decoration: underline; }
    .timeline-bar { height: 9px; display: flex; overflow: hidden; border-radius: 999px; background: var(--accent-soft); margin-bottom: 7px; }
    .timeline-segment { height: 100%; min-width: 2px; }
    .timeline-members { display: flex; flex-wrap: wrap; gap: 6px; }
    .fallback-badge { color: var(--amber); font-size: 11px; margin-left: 4px; }
    @media (max-width: 760px) { .timeline-row { grid-template-columns: 1fr; } }
    @media (max-width: 940px) {
      .auth { grid-template-columns: 1fr 1fr; }
      .quota-grid, .summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .hero { flex-direction: column; }
    }
    @media (max-width: 560px) {
      .auth, .quota-grid, .summary-grid { grid-template-columns: 1fr; }
      section .panel > div[style*="grid-template-columns"] { grid-template-columns: 1fr !important; }
      .shell { width: min(100% - 20px, 1220px); padding-top: 16px; }
    }
  </style>
</head>
<body>
  <main class="shell">
    <div class="hero">
      <div>
        <h1 id="familyTitle">Antigravity 家庭组用量</h1>
        <div class="subtle">家庭成员共享配额、费用与会话消耗的一页式仪表盘</div>
      </div>
    </div>

    <div class="panel auth">
      <input id="apiKey" type="password" autocomplete="off" placeholder="API Key（保存在本机浏览器）">
      <input id="memberId" autocomplete="off" placeholder="我是谁：成员 ID（可选）">
      <select id="accountSelect" aria-label="账号">
        <option value="all">全部账号</option>
      </select>
      <div class="range" aria-label="时间范围">
        <button data-range="current_week" class="active">本重置周期</button>
        <button data-range="1h">近 1 小时</button>
        <button data-range="5h">近 5 小时</button>
        <button data-range="24h">近 24 小时</button>
        <button data-range="today">今日</button>
        <button data-range="7d">近 7 天</button>
        <button data-range="30d">近 30 天</button>
        <button data-range="all">全部</button>
        <button data-range="custom">自定义时段</button>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:flex-end">
        <label class="toggle"><input id="onlyMine" type="checkbox">只看自己</label>
        <label class="toggle"><input id="autoRefresh" type="checkbox" checked>1 分钟自动刷新</label>
        <button id="refresh" class="primary">刷新</button>
      </div>
    </div>
    <div id="customRangeBar" class="panel custom-range" hidden>
      <input id="customStart" type="datetime-local" aria-label="开始时间">
      <span class="subtle">~</span>
      <input id="customEnd" type="datetime-local" aria-label="结束时间">
      <button id="customApply" class="primary">查询时段</button>
      <div class="custom-presets">
        <button data-preset="1h">过去 1 小时</button>
        <button data-preset="3h">过去 3 小时</button>
        <button data-preset="5h">过去 5 小时</button>
        <button data-preset="today">今天 00:00–现在</button>
        <button data-preset="yesterday">昨天全天</button>
      </div>
    </div>
    <div id="status"></div>
    <div id="windowRange" class="subtle"></div>

    <section class="panel" style="padding:16px">
      <h2 style="margin-top:0">Ultra 本周期额度汇总 & 最新剩余配额</h2>
      <div id="ultraMeta" class="subtle" style="margin-bottom:12px"></div>
      <div id="summaryCards" class="summary-grid"></div>
      <div style="height:14px"></div>
      <div id="allocationStrip"></div>
      <div style="height:14px"></div>
      <div id="quotaCards" class="quota-grid"></div>
    </section>

    <section>
      <h2>时段活跃分布（该时段谁在用）</h2>
      <div class="panel">
        <div id="timelineLegend" class="timeline-legend"></div>
        <div id="timelineList" class="timeline-list"></div>
        <div id="timelineEmpty" class="empty" hidden>当前选定范围内暂无时段活跃记录</div>
      </div>
    </section>

    <section>
      <h2>成员明细</h2>
      <div class="panel table-wrap">
        <table>
          <thead><tr>
            <th>成员</th><th class="numeric">费用</th><th>占比</th><th class="numeric">Token</th><th class="numeric">会话数</th><th class="numeric">5h 额度</th><th class="numeric">周额度</th><th class="numeric">本周额度已用</th><th>最近活跃</th>
          </tr></thead>
          <tbody id="memberRows"></tbody>
        </table>
        <div id="memberEmpty" class="empty" hidden>还没有成员用量</div>
      </div>
    </section>

    <section>
      <h2>多设备合并管理</h2>
      <div class="panel" style="padding:16px">
        <div class="subtle" style="margin-bottom:12px">同一人多台设备：① 在 cc-switch 成员 ID 填 成员名__设备名（如 chunzhi__mac、chunzhi__pc）自动合并；② 或将已有不同成员 ID 在下方一键合并。</div>
        <div style="display:grid;grid-template-columns:minmax(140px,1fr) auto minmax(140px,1fr) minmax(140px,1fr) auto;gap:8px;align-items:center">
          <input list="rawMemberList" id="mergeSource" autocomplete="off" placeholder="被合并设备/ID">
          <span class="subtle">→</span>
          <input list="rawMemberList" id="mergeTarget" autocomplete="off" placeholder="主成员 ID">
          <input id="mergeName" autocomplete="off" placeholder="合并后显示名（可选）">
          <button id="mergeAdd" class="primary">添加合并</button>
        </div>
        <datalist id="rawMemberList"></datalist>
        <div id="mergeList" style="margin-top:12px"></div>
      </div>
    </section>

    <section>
      <h2>最近会话</h2>
      <div class="panel table-wrap">
        <table>
          <thead><tr>
            <th>会话</th><th>成员</th><th>模型</th><th class="numeric">Token</th><th class="numeric">费用</th><th class="numeric">5h %</th><th class="numeric">周 %</th><th>最后活跃</th>
          </tr></thead>
          <tbody id="sessionRows"></tbody>
        </table>
        <div id="sessionEmpty" class="empty" hidden>还没有会话用量</div>
      </div>
    </section>
  </main>

  <script>
    var AUTO_REFRESH_MS = 60000;
    var state = { range: "current_week", accountKey: "all", customStart: null, customEnd: null, autoRefresh: true, autoRefreshTimer: null, inFlight: 0, refreshSeq: 0, authFailed: false, renderedAccountsKey: null };
    var numberFormat = new Intl.NumberFormat("zh-CN");

    function byId(id) { return document.getElementById(id); }
    function clearNode(node) { while (node.firstChild) node.removeChild(node.firstChild); }
    function el(tag, className, text) {
      var node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }
    function fmtInt(value) { return numberFormat.format(Math.round(Number(value) || 0)); }
    function fmtCost(value) { return "$" + (Number(value) || 0).toFixed(4); }
    function fmtPct(value) { return (Number(value) || 0).toFixed(1) + "%"; }
    function fmtTime(seconds) {
      if (!seconds) return "—";
      return new Date(seconds * 1000).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    }
    function shortSession(id) { return id.length > 12 ? id.slice(0, 8) + "…" : id; }
    function setStatus(message, isError) {
      var status = byId("status");
      status.textContent = message || "";
      status.className = isError ? "error" : "";
    }
    function apiKey() { return byId("apiKey").value.trim(); }
    function memberId() { return byId("memberId").value.trim().toLowerCase(); }
    function authHeaders() {
      var key = apiKey();
      return key ? { "Authorization": "Bearer " + key } : {};
    }
    async function api(path, options) {
      options = options || {};
      var headers = Object.assign({}, authHeaders(), options.headers || {});
      var init = { method: options.method || "GET", headers: headers, cache: "no-store" };
      if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(options.body);
      }
      var response = await fetch(path, init);
      var data = await response.json().catch(function() { return {}; });
      if (!response.ok) throw new Error(data.error || ("HTTP " + response.status));
      return data;
    }
    function tierName(name) {
      var names = {
        "agy_gemini_five_hour": "Gemini 5 小时",
        "agy_gemini_weekly": "Gemini 每周",
        "agy_gemini_argon_weekly": "Gemini Argon 每周",
        "agy_claude_gpt_five_hour": "Claude/GPT 5 小时",
        "agy_claude_gpt_weekly": "Claude/GPT 每周",
        "agy_third_party_five_hour": "Claude / GPT 5 小时",
        "agy_third_party_weekly": "Claude / GPT 每周"
      };
      return names[name] || name.replace(/^agy_/, "").replace(/_/g, " ");
    }
    function resetCountdown(iso) {
      if (!iso) return "满额 / 未开始计时";
      var end = Date.parse(iso);
      if (!Number.isFinite(end)) return "满额 / 未开始计时";
      var diff = end - Date.now();
      if (diff <= 0) return "即将重置";
      var hours = Math.floor(diff / 3600000);
      var days = Math.floor(hours / 24);
      if (days > 0) return days + " 天 " + (hours % 24) + " 小时后重置";
      var minutes = Math.max(1, Math.floor((diff % 3600000) / 60000));
      return hours + " 小时 " + minutes + " 分钟后重置";
    }
    function meter(percent) {
      var outer = el("div", "meter");
      if (percent <= 20) outer.classList.add("red");
      else if (percent <= 50) outer.classList.add("amber");
      var inner = el("span");
      inner.style.width = Math.max(0, Math.min(100, percent)) + "%";
      outer.appendChild(inner);
      return outer;
    }
    function smallMeter(percent) {
      var outer = el("div", "mini-meter");
      var inner = el("span");
      inner.style.width = Math.max(0, Math.min(100, percent)) + "%";
      outer.appendChild(inner);
      return outer;
    }
    function card(label, value, note) {
      var node = el("div", "panel card");
      node.appendChild(el("div", "label", label));
      node.appendChild(el("div", "value", value));
      if (note) node.appendChild(el("div", "note", note));
      return node;
    }
    function renderQuota(latestQuota) {
      var container = byId("quotaCards");
      clearNode(container);
      if (!latestQuota || !latestQuota.tiers || latestQuota.tiers.length === 0) {
        container.appendChild(card("配额快照", "暂无", "等待第一位成员上报配额"));
        return;
      }
      latestQuota.tiers.forEach(function(tier) {
        var remaining = Number(tier.remainingPct) || 0;
        var node = card(tierName(tier.name), fmtPct(remaining), "已用 " + fmtPct(tier.utilization) + " · " + resetCountdown(tier.resetsAt));
        node.appendChild(meter(remaining));
        container.appendChild(node);
      });
    }
    function renderSummary(data) {
      var container = byId("summaryCards");
      clearNode(container);
      var total = data.familyTotal || {};
      var mine = data.myUsage;
      var overview = data.ultraOverview || {};
      var tiers = overview.cycleTiers || [];
      var gemini = tiers.filter(function(tier) { return !/third_party|claude|gpt/.test(tier.tierName); })[0];
      var third = tiers.filter(function(tier) { return /third_party|claude|gpt/.test(tier.tierName); })[0];
      container.appendChild(card("Ultra 周期总费用", fmtCost(total.totalCostUsd), fmtInt(total.requestCount) + " 次请求 · " + fmtInt(overview.activeMemberCount || (data.members || []).length) + " 位活跃成员"));
      container.appendChild(card("Ultra 周期总 Token", fmtInt(total.totalTokens), "输入 " + fmtInt(total.inputTokens) + " · 输出 " + fmtInt(total.outputTokens)));
      container.appendChild(card("Gemini 每周 Ultra 总览", gemini ? "已用 " + fmtPct(gemini.accountUsedPct) + " / 剩 " + fmtPct(gemini.remainingPct) : "—", gemini ? "接入前基线 " + fmtPct(gemini.baselineUsedPct) + " · 本周期净增 " + fmtPct(gemini.trackedUsedPct) + " · " + resetCountdown(gemini.resetsAt) : "等待配额上报"));
      container.appendChild(card("Claude / GPT 每周 Ultra 总览", third ? "已用 " + fmtPct(third.accountUsedPct) + " / 剩 " + fmtPct(third.remainingPct) : (mine ? fmtPct(mine.maxWeeklyQuotaUsedPct) : "—"), third ? "接入前基线 " + fmtPct(third.baselineUsedPct) + " · 本周期净增 " + fmtPct(third.trackedUsedPct) + " · " + resetCountdown(third.resetsAt) : (mine ? "我的费用 " + fmtCost(mine.totalCostUsd) + " · 占比 " + fmtPct(mine.costSharePct) : "等待配额上报")));
    }
    function tdNumeric(text) {
      var td = el("td", "numeric", text);
      return td;
    }
    var memberPalette = ["#5268dc", "#18a058", "#d99000", "#d64545", "#8b5cf6", "#0891b2", "#db2777", "#64748b"];
    function memberColor(memberId, index) {
      var key = String(memberId || "");
      var hash = 0;
      for (var i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
      return memberPalette[(hash + (Number(index) || 0)) % memberPalette.length];
    }
    function localInputValue(date) {
      function pad(value) { return String(value).padStart(2, "0"); }
      return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + "T" + pad(date.getHours()) + ":" + pad(date.getMinutes());
    }
    function parseLocalInput(value) {
      var time = new Date(value).getTime();
      return Number.isFinite(time) ? Math.floor(time / 1000) : null;
    }
    function setCustomInputs(start, end) {
      state.customStart = start;
      state.customEnd = end;
      byId("customStart").value = localInputValue(new Date(start * 1000));
      byId("customEnd").value = localInputValue(new Date(end * 1000));
    }
    function initializeCustomInputs() {
      var now = Math.floor(Date.now() / 1000);
      if (!state.customStart || !state.customEnd) setCustomInputs(now - 3 * 3600, now);
    }
    function applyCustomRange(start, end) {
      if (!start || !end) return;
      setCustomInputs(Math.min(start, end), Math.max(start, end));
      state.range = "custom";
      Array.prototype.forEach.call(document.querySelectorAll("[data-range]"), function(button) {
        button.classList.toggle("active", button.getAttribute("data-range") === "custom");
      });
      byId("customRangeBar").hidden = false;
      refresh();
    }
    function renderTimeline(timeline) {
      var list = byId("timelineList");
      var legend = byId("timelineLegend");
      clearNode(list);
      clearNode(legend);
      var buckets = (timeline || []).slice().sort(function(a, b) { return b.bucketStart - a.bucketStart; });
      byId("timelineEmpty").hidden = buckets.length > 0;
      var memberIds = [];
      buckets.forEach(function(bucket) {
        (bucket.members || []).forEach(function(member) {
          if (memberIds.indexOf(member.memberId) < 0) memberIds.push(member.memberId);
        });
      });
      memberIds.forEach(function(id, index) {
        var pill = el("span", "legend-pill", "● " + id);
        pill.style.color = memberColor(id, index);
        legend.appendChild(pill);
      });
      var maxCost = Math.max.apply(null, [0].concat(buckets.map(function(bucket) { return Number(bucket.totalCostUsd) || 0; })));
      buckets.forEach(function(bucket) {
        var row = el("div", "timeline-row");
        var hour = el("div", "timeline-hour", fmtTime(bucket.bucketStart) + "–" + new Date(bucket.bucketEnd * 1000).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }));
        hour.title = "点击查询这一小时";
        hour.addEventListener("click", function() { applyCustomRange(bucket.bucketStart, bucket.bucketEnd); });
        row.appendChild(hour);
        var middle = el("div");
        var bar = el("div", "timeline-bar");
        var scale = maxCost > 0 ? (Number(bucket.totalCostUsd) || 0) / maxCost : 0;
        bar.style.width = Math.max(6, scale * 100) + "%";
        var totalCost = Number(bucket.totalCostUsd) || 0;
        (bucket.members || []).forEach(function(member) {
          var segment = document.createElement("span");
          segment.className = "timeline-segment";
          segment.style.background = memberColor(member.memberId, memberIds.indexOf(member.memberId));
          segment.style.width = totalCost > 0 ? Math.max(2, ((Number(member.totalCostUsd) || 0) / totalCost) * 100) + "%" : "2px";
          bar.appendChild(segment);
        });
        middle.appendChild(bar);
        var pills = el("div", "timeline-members");
        (bucket.members || []).forEach(function(member) {
          var share = totalCost > 0 ? ((Number(member.totalCostUsd) || 0) / totalCost) * 100 : 0;
          var pill = el("span", "member-pill", "● " + (member.memberName || member.memberId) + " " + fmtCost(member.totalCostUsd) + " (" + share.toFixed(0) + "%) · " + fmtInt(member.requestCount) + "次");
          pill.style.color = memberColor(member.memberId, memberIds.indexOf(member.memberId));
          if (bucket.source === "slices_fallback") pill.appendChild(el("span", "fallback-badge", "会话推算"));
          pills.appendChild(pill);
        });
        middle.appendChild(pills);
        row.appendChild(middle);
        row.appendChild(el("div", "subtle", fmtCost(bucket.totalCostUsd) + " · " + fmtInt(bucket.totalTokens) + " tok"));
        list.appendChild(row);
      });
    }
    function renderMembers(members) {
      var body = byId("memberRows");
      clearNode(body);
      byId("memberEmpty").hidden = members.length > 0;
      members.forEach(function(member) {
        var tr = document.createElement("tr");
        var memberNameCell = el("td", "member-name", member.memberName || member.memberId);
        if (member.accountKeys && member.accountKeys.length) {
          var accountSub = el("div", "subtle", member.accountKeys.join(" · "));
          accountSub.style.fontSize = "11px";
          accountSub.style.fontWeight = "400";
          memberNameCell.appendChild(accountSub);
        }
        var allDevices = member.devices || [];
        var showDevices = allDevices.length > 1 || allDevices.some(function(device) {
          return device.deviceName || device.deviceId !== "default" || device.sourceMemberId !== member.memberId;
        });
        if (showDevices) {
          var deviceText = allDevices.map(function(device) {
            var label = device.deviceName || (device.deviceId !== "default" ? device.deviceId : device.sourceMemberId);
            return label + " (" + fmtCost(device.totalCostUsd) + ")";
          }).join(" · ");
          var deviceSub = el("div", "subtle", allDevices.length + " 台设备：" + deviceText);
          deviceSub.style.fontSize = "11px";
          deviceSub.style.fontWeight = "400";
          memberNameCell.appendChild(deviceSub);
        }
        tr.appendChild(memberNameCell);
        tr.appendChild(tdNumeric(fmtCost(member.totalCostUsd)));
        var share = document.createElement("td");
        share.appendChild(el("div", "", fmtPct(member.costSharePct)));
        share.appendChild(smallMeter(member.costSharePct));
        tr.appendChild(share);
        tr.appendChild(tdNumeric(fmtInt(member.totalTokens)));
        tr.appendChild(tdNumeric(fmtInt(member.sessionCount)));
        tr.appendChild(tdNumeric(fmtPct(member.quotaDelta5hPct)));
        tr.appendChild(tdNumeric(fmtPct(member.quotaDeltaWeeklyPct)));
        var weekly = document.createElement("td");
        weekly.className = "numeric";
        weekly.appendChild(el("div", "", fmtPct(member.maxWeeklyQuotaUsedPct)));
        if ((member.maxWeeklyQuotaUsedPct || 0) >= 20) {
          var cap = el("span", "", "≥20%");
          cap.style.color = "var(--red)";
          cap.style.fontWeight = "700";
          weekly.appendChild(cap);
        }
        if (member.weeklyQuotaTiers && member.weeklyQuotaTiers.length > 0) {
          var detail = member.weeklyQuotaTiers.map(function(tier) {
            return (/third_party|claude|gpt/.test(tier.tierName) ? "3P" : "Gemini") + " " + fmtPct(tier.memberUsedPct);
          }).join(" · ");
          var sub = el("div", "subtle", detail);
          sub.style.fontSize = "11px";
          weekly.appendChild(sub);
        }
        tr.appendChild(weekly);
        tr.appendChild(el("td", "", fmtTime(member.lastSeenAt)));
        body.appendChild(tr);
      });
    }
    function renderSessions(sessions) {
      var body = byId("sessionRows");
      clearNode(body);
      byId("sessionEmpty").hidden = sessions.length > 0;
      sessions.forEach(function(session) {
        var tr = document.createElement("tr");
        var id = el("td", "", shortSession(session.sessionId || ""));
        id.title = session.sessionId || "";
        tr.appendChild(id);
        var sessionMemberCell = el("td", "", session.memberName || session.memberId);
        var sessionDeviceLabel = session.deviceName || (session.deviceId && session.deviceId !== "default" ? session.deviceId : "") || (session.sourceMemberId && session.sourceMemberId !== session.memberId ? session.sourceMemberId : "");
        if (sessionDeviceLabel) {
          var sessionDeviceSub = el("div", "subtle", sessionDeviceLabel);
          sessionDeviceSub.style.fontSize = "11px";
          sessionMemberCell.appendChild(sessionDeviceSub);
        }
        tr.appendChild(sessionMemberCell);
        tr.appendChild(el("td", "", session.model || "unknown"));
        tr.appendChild(tdNumeric(fmtInt(session.totalTokens)));
        tr.appendChild(tdNumeric(fmtCost(session.totalCostUsd)));
        tr.appendChild(tdNumeric(fmtPct(session.quotaDelta5hPct)));
        tr.appendChild(tdNumeric(fmtPct(session.quotaDeltaWeeklyPct)));
        tr.appendChild(el("td", "", fmtTime(session.lastSeenAt)));
        body.appendChild(tr);
      });
    }
    function syncAccountSelect(accounts) {
      accounts = accounts || [];
      var key = JSON.stringify(accounts);
      var select = byId("accountSelect");
      var previous = state.accountKey || "all";
      var changedAccount = accounts.indexOf(state.accountKey) < 0 && state.accountKey !== "all";
      if (key !== state.renderedAccountsKey) {
        state.renderedAccountsKey = key;
        clearNode(select);
        var allOption = document.createElement("option");
        allOption.value = "all";
        allOption.textContent = accounts.length === 0 ? "暂无已上报账号" : "Ultra 家庭组总览（全部成员）";
        select.appendChild(allOption);
        accounts.forEach(function(account) {
          var option = document.createElement("option");
          option.value = account;
          option.textContent = account;
          select.appendChild(option);
        });
      }
      if (accounts.indexOf(previous) >= 0 || previous === "all") select.value = previous;
      if (!select.value || (accounts.indexOf(select.value) < 0 && select.value !== "all")) select.value = "all";
      state.accountKey = select.value;
      return changedAccount && state.accountKey === "all";
    }
    async function fetchSummary() {
      var params = new URLSearchParams();
      params.set("range", state.range);
      params.set("accountKey", state.accountKey || "all");
      if (memberId()) params.set("memberId", memberId());
      if (!byId("onlyMine").checked) params.set("scope", "all");
      if (state.range === "custom" && state.customStart && state.customEnd) {
        params.set("startAt", String(state.customStart));
        params.set("endAt", String(state.customEnd));
      }
      return await api("/api/summary?" + params.toString());
    }
    function renderMergeManager(data) {
      var datalist = byId("rawMemberList");
      clearNode(datalist);
      (data.rawMembers || []).forEach(function(member) {
        var option = document.createElement("option");
        option.value = member;
        datalist.appendChild(option);
      });
      var list = byId("mergeList");
      clearNode(list);
      var rules = data.merges || [];
      if (!rules.length) {
        list.appendChild(el("div", "subtle", "暂无手动合并规则"));
        return;
      }
      rules.forEach(function(rule) {
        var row = el("div", "member-pill", rule.sourceMemberId + " → " + rule.targetMemberId + (rule.targetMemberName ? "（" + rule.targetMemberName + "）" : ""));
        row.style.marginRight = "7px";
        row.style.marginTop = "7px";
        var button = document.createElement("button");
        button.textContent = "取消合并";
        button.style.padding = "3px 7px";
        button.style.marginLeft = "7px";
        button.addEventListener("click", function() {
          api("/api/merges?sourceMemberId=" + encodeURIComponent(rule.sourceMemberId), { method: "DELETE" }).then(function() {
            refresh();
          }).catch(function(error) {
            setStatus(error && error.message ? error.message : String(error), true);
          });
        });
        row.appendChild(button);
        list.appendChild(row);
      });
    }
    async function addMergeRule() {
      var source = byId("mergeSource").value.trim();
      var target = byId("mergeTarget").value.trim();
      var name = byId("mergeName").value.trim();
      if (!source || !target) {
        setStatus("请填写被合并设备/ID 和主成员 ID", true);
        return;
      }
      try {
        await api("/api/merges", { method: "POST", body: { sourceMemberId: source, targetMemberId: target, targetMemberName: name } });
        byId("mergeSource").value = "";
        byId("mergeTarget").value = "";
        byId("mergeName").value = "";
        refresh();
      } catch (error) {
        setStatus(error && error.message ? error.message : String(error), true);
      }
    }

    function renderSummaryData(data) {
      byId("familyTitle").textContent = data.familyName || "Antigravity 家庭组用量";
      renderQuota(data.latestQuota);
      var windowNode = byId("windowRange");
      var baselineTier = null;
      (data.members || []).forEach(function(member) {
        (member.weeklyQuotaTiers || []).forEach(function(tier) {
          if (!baselineTier && Number(tier.baselineUsedPct) > 0.05) baselineTier = tier;
        });
      });
      if (!baselineTier && data.myUsage) {
        (data.myUsage.weeklyQuotaTiers || []).forEach(function(tier) {
          if (!baselineTier && Number(tier.baselineUsedPct) > 0.05) baselineTier = tier;
        });
      }
      var baselineNote = baselineTier ? "（本周期接入前已用 " + fmtPct(baselineTier.baselineUsedPct) + "，个人额度仅按接入后新增 " + fmtPct(baselineTier.trackedUsedPct) + " 分摊；下个重置周期起从 0% 起算）" : "";
      var windowLabel = data.range === "current_week" ? "当前 Gemini 周窗口：" : "查询时段：";
      var quotaDeltaText = "";
      if (data.rangeQuotaDelta && data.rangeQuotaDelta.length > 0) {
        quotaDeltaText = " · 时段配额变化：" + data.rangeQuotaDelta.map(function(tier) {
          return tier.tierName + " " + fmtPct(tier.startUsedPct) + "→" + fmtPct(tier.endUsedPct) + " (" + (tier.deltaPct >= 0 ? "+" : "") + fmtPct(tier.deltaPct) + ")";
        }).join("，");
      }
      windowNode.textContent = data.windowStart && data.windowEnd ? windowLabel + fmtTime(data.windowStart) + " ~ " + fmtTime(data.windowEnd) + (data.range === "current_week" ? baselineNote : "") + quotaDeltaText : "";
      var meta = byId("ultraMeta");
      var quotaReporter = data.latestQuota ? (data.latestQuota.reportedBy || "—") : "—";
      if (data.latestQuota && data.latestQuota.deviceName) quotaReporter += "（" + data.latestQuota.deviceName + "）";
      meta.textContent = data.latestQuota ? "最新配额上报：" + quotaReporter + " · " + fmtTime(data.latestQuota.capturedAt) + "（按最新上报实时更新，谷歌反刍自动同步）" : "等待最新配额上报";
      var strip = byId("allocationStrip");
      clearNode(strip);
      var membersForStrip = data.members || [];
      if (membersForStrip.length) {
        var totalStripCost = membersForStrip.reduce(function(sum, member) { return sum + (Number(member.totalCostUsd) || 0); }, 0);
        var bar = el("div", "timeline-bar");
        bar.style.width = "100%";
        membersForStrip.forEach(function(member, index) {
          var seg = document.createElement("span");
          seg.className = "timeline-segment";
          seg.style.background = memberColor(member.memberId, index);
          seg.style.width = totalStripCost > 0 ? Math.max(2, member.totalCostUsd / totalStripCost * 100) + "%" : "2px";
          bar.appendChild(seg);
        });
        strip.appendChild(bar);
        var pills = el("div", "timeline-members");
        pills.style.marginTop = "7px";
        membersForStrip.forEach(function(member, index) {
          var pill = el("span", "member-pill", "● " + member.memberName + " · 费用占比 " + fmtPct(member.costSharePct) + " · 本周期已用 " + fmtPct(member.maxWeeklyQuotaUsedPct) + " / 20%");
          pill.style.color = member.maxWeeklyQuotaUsedPct >= 20 ? "var(--red)" : memberColor(member.memberId, index);
          pills.appendChild(pill);
        });
        strip.appendChild(pills);
      }
      renderSummary(data);
      renderTimeline(data.timeline || []);
      renderMembers(data.members || []);
      renderSessions(data.sessions || []);
      renderMergeManager(data);
    }
    function stopAutoRefresh() {
      if (state.autoRefreshTimer) {
        clearInterval(state.autoRefreshTimer);
        state.autoRefreshTimer = null;
      }
    }
    function scheduleAutoRefresh() {
      stopAutoRefresh();
      if (state.autoRefresh && !document.hidden && !state.authFailed && apiKey()) {
        state.autoRefreshTimer = setInterval(function() { refresh({ silent: true }); }, AUTO_REFRESH_MS);
      }
    }
    async function refresh(options) {
      var silent = Boolean(options && options.silent);
      if (silent && (!state.autoRefresh || document.hidden || state.inFlight > 0 || state.authFailed || !apiKey())) return;
      if (!silent) {
        state.authFailed = false;
        setStatus("正在刷新…", false);
      }
      var seq = ++state.refreshSeq;
      state.inFlight += 1;
      try {
        var data = await fetchSummary();
        if (seq !== state.refreshSeq) return;
        if (syncAccountSelect(data.accounts)) {
          data = await fetchSummary();
          if (seq !== state.refreshSeq) return;
          syncAccountSelect(data.accounts);
        }
        renderSummaryData(data);
        setStatus("已更新 " + new Date().toLocaleTimeString("zh-CN") + (state.autoRefresh ? "（每 1 分钟自动刷新）" : ""), false);
      } catch (error) {
        if (seq !== state.refreshSeq) return;
        var message = error && error.message ? error.message : String(error);
        if (message === "unauthorized") {
          state.authFailed = true;
          stopAutoRefresh();
          setStatus("API Key 不正确或尚未填写", true);
        } else if (!silent) {
          setStatus(message, true);
        }
      } finally {
        state.inFlight = Math.max(0, state.inFlight - 1);
        if (!silent) scheduleAutoRefresh();
      }
    }
    function bindControls() {
      byId("apiKey").value = localStorage.getItem("agyFamilyApiKey") || "";
      byId("memberId").value = localStorage.getItem("agyFamilyMemberId") || "";
      state.accountKey = localStorage.getItem("agyFamilyAccountKey") || "all";
      state.autoRefresh = localStorage.getItem("agyFamilyAutoRefresh") !== "0";
      byId("autoRefresh").checked = state.autoRefresh;
      byId("apiKey").addEventListener("input", function() {
        localStorage.setItem("agyFamilyApiKey", byId("apiKey").value.trim());
        state.authFailed = false;
        scheduleAutoRefresh();
      });
      byId("apiKey").addEventListener("keydown", function(event) {
        if (event.key === "Enter") refresh();
      });
      byId("memberId").addEventListener("input", function() {
        localStorage.setItem("agyFamilyMemberId", byId("memberId").value.trim());
        refresh();
      });
      byId("accountSelect").addEventListener("change", function() {
        state.accountKey = byId("accountSelect").value;
        localStorage.setItem("agyFamilyAccountKey", state.accountKey);
        refresh();
      });
      Array.prototype.forEach.call(document.querySelectorAll("[data-range]"), function(button) {
        button.addEventListener("click", function() {
          state.range = button.getAttribute("data-range");
          byId("customRangeBar").hidden = state.range !== "custom";
          if (state.range === "custom") initializeCustomInputs();
          Array.prototype.forEach.call(document.querySelectorAll("[data-range]"), function(other) {
            other.classList.toggle("active", other === button);
          });
          refresh();
        });
      });
      byId("autoRefresh").addEventListener("change", function() {
        state.autoRefresh = byId("autoRefresh").checked;
        localStorage.setItem("agyFamilyAutoRefresh", state.autoRefresh ? "1" : "0");
        scheduleAutoRefresh();
        if (state.autoRefresh) refresh({ silent: true });
        else if (byId("status").className !== "error") setStatus("已暂停自动刷新", false);
      });
      document.addEventListener("visibilitychange", function() {
        if (document.hidden) stopAutoRefresh();
        else {
          scheduleAutoRefresh();
          if (state.autoRefresh && !state.authFailed && apiKey()) refresh({ silent: true });
        }
      });
      byId("onlyMine").addEventListener("change", refresh);
      byId("refresh").addEventListener("click", refresh);
      byId("mergeAdd").addEventListener("click", addMergeRule);
      byId("customApply").addEventListener("click", function() {
        var start = parseLocalInput(byId("customStart").value);
        var end = parseLocalInput(byId("customEnd").value);
        applyCustomRange(start, end);
      });
      Array.prototype.forEach.call(document.querySelectorAll("[data-preset]"), function(button) {
        button.addEventListener("click", function() {
          var preset = button.getAttribute("data-preset");
          var now = Math.floor(Date.now() / 1000);
          var start = now - 3 * 3600;
          var end = now;
          if (preset === "1h") start = now - 3600;
          if (preset === "5h") start = now - 5 * 3600;
          if (preset === "today") {
            var day = new Date(); day.setHours(0, 0, 0, 0); start = Math.floor(day.getTime() / 1000);
          }
          if (preset === "yesterday") {
            var yesterday = new Date(); yesterday.setHours(0, 0, 0, 0); yesterday.setDate(yesterday.getDate() - 1);
            start = Math.floor(yesterday.getTime() / 1000); end = start + 86400;
          }
          applyCustomRange(start, end);
        });
      });
      initializeCustomInputs();
    }
    bindControls();
    scheduleAutoRefresh();
    refresh();
  </script>
</body>
</html>`;

function timingSafeEqual(left: string, right: string): boolean {
  return constantTimeEqual(left, right);
}

async function proxyToUpstream(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  try {
    const target = new URL(url.pathname + url.search, env.UPSTREAM_URL?.trim());
    const headers = new Headers();
    for (const name of ["authorization", "content-type", "accept"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    if (env.PROXY_SECRET?.trim()) {
      headers.set("x-proxy-secret", env.PROXY_SECRET.trim());
    }
    const body =
      request.method === "GET" || request.method === "HEAD"
        ? undefined
        : await request.arrayBuffer();
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
    });
    const responseHeaders = new Headers(upstream.headers);
    for (const name of [
      "transfer-encoding",
      "connection",
      "keep-alive",
      "content-encoding",
      "content-length",
    ]) {
      responseHeaders.delete(name);
    }
    responseHeaders.set("Cache-Control", "no-store");
    if (url.pathname.startsWith("/api/")) {
      for (const [name, value] of Object.entries(CORS_HEADERS))
        responseHeaders.set(name, value);
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    console.error("upstream proxy request failed", error);
    return json({ error: "upstream_unavailable" }, 502);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (env.UPSTREAM_URL?.trim()) {
        return await proxyToUpstream(request, env);
      }
      const proxySecret = env.PROXY_SECRET?.trim() || "";
      const healthCheck =
        url.pathname === "/api/health" && request.method === "GET";
      if (
        proxySecret &&
        request.method !== "OPTIONS" &&
        !healthCheck &&
        !timingSafeEqual(
          request.headers.get("x-proxy-secret") || "",
          proxySecret,
        )
      ) {
        return json({ error: "forbidden" }, 403);
      }
      if (url.pathname.startsWith("/api/")) {
        if (!env.DB) return json({ error: "database_not_configured" }, 500);
        return await handleApi(request, { ...env, DB: env.DB });
      }
      if (url.pathname === "/" && request.method === "GET") {
        return new Response(HTML, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
          },
        });
      }
      return new Response("Not found", { status: 404 });
    } catch (error) {
      console.error("agy-family-usage request failed", error);
      if (String(error).includes("exceeded D1's free tier")) {
        return json({ error: "d1_daily_read_limit_exceeded" }, 429);
      }
      return json({ error: "internal_error" }, 500);
    }
  },
};
