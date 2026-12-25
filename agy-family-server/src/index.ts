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

/** Antigravity bills Gemini and Claude/GPT models against separate quota pools. */
type PoolName = "gemini" | "third_party" | "unknown";
const POOL_NAMES: PoolName[] = ["gemini", "third_party", "unknown"];

interface PoolCounters {
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
}

interface PoolUsage extends PoolCounters {
  sessionCount: number;
  costSharePct: number;
  quotaDelta5hPct: number;
  quotaDeltaWeeklyPct: number;
}

type PoolUsageMap = Record<PoolName, PoolUsage>;

interface PoolWindow {
  pool: "gemini" | "third_party";
  tierName: string | null;
  windowStart: number | null;
  windowEnd: number | null;
  resetsAt: string | null;
  rolledOver: boolean;
}

interface TierWindow {
  windowStart: number | null;
  windowEnd: number | null;
  rolledOver: boolean;
}

interface UsageSliceInput {
  memberId: string;
  memberName: string;
  accountKey: string;
  deviceId: string;
  deviceName: string;
  dateUtc: string;
  sessionId: string;
  slicePart: string;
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
  poolUsage: Partial<Record<PoolName, PoolCounters>>;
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
  source: "hourly" | "calls" | "slices_fallback";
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
  poolUsage: Partial<Record<PoolName, PoolCounters>>;
  lastSeenAt: number;
  source: "hourly" | "calls" | "slices_fallback";
}

interface SliceActivityRow {
  memberId: string;
  sourceMemberId: string;
  memberName: string;
  accountKey: string;
  deviceId: string;
  deviceName: string;
  sessionId: string;
  model: string;
  pool: PoolName;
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
  poolUsage: PoolUsageMap;
}

interface SummarySession {
  sessionId: string;
  memberId: string;
  memberName: string;
  deviceId?: string;
  deviceName?: string;
  sourceMemberId?: string;
  model: string;
  pool: PoolName;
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
  // Tiers whose reset time passed after the snapshot; shown as a fresh 0% window.
  rolledOverTiers: string[];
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
  rolledOver: boolean;
}

interface UltraOverview {
  activeMemberCount: number;
  reportedAccountCount: number;
  latestReportedBy: string | null;
  latestReportedAt: number | null;
  latestReportedAccount: string | null;
  cycleTiers: UltraCycleTierSummary[];
}

interface DeviceStatus {
  memberId: string;
  memberName: string;
  deviceId: string;
  deviceName: string;
  os: string;
  clientVersion: string;
  problem: string;
  seenAt: number;
  lastUsageAt: number | null;
}

interface UnattributedUsage {
  memberId: string;
  sourceMemberId: string;
  memberName: string;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  firstSeenAt: number;
  lastSeenAt: number;
  assignedTo: string | null;
}

interface QuotaSettings {
  plan: "" | "pro" | "ultra5" | "ultra20";
  proBaseUsd: {
    gemini: number | null;
    third_party: number | null;
  };
}

interface UntrackedPoolSummary {
  pool: "gemini" | "third_party";
  tierName: string | null;
  capacityUsd: number | null;
  usedUsd: number | null;
  trackedUsd: number;
  untrackedUsd: number | null;
  untrackedPct: number | null;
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
  familyTotalByPool: PoolUsageMap;
  poolWindows: PoolWindow[];
  members: SummaryMember[];
  myUsage: SummaryMember | null;
  sessions: SummarySession[];
  latestQuota: LatestQuota | null;
  timeline: SummaryTimelineBucket[];
  rangeQuotaDelta?: RangeQuotaDeltaTier[];
  ultraOverview: UltraOverview;
  merges: MemberMergeRule[];
  rawMembers: string[];
  devices: DeviceStatus[];
  unattributed: UnattributedUsage[];
  untracked: UntrackedPoolSummary[];
  quotaSettings: QuotaSettings;
  capacityEstimate: { gemini: number | null; third_party: number | null };
}

const DEFAULT_FAMILY_NAME = "Google AI Ultra 家庭组";
const MAX_SLICES_PER_REPORT = 1000;
const MAX_SNAPSHOTS_FALLBACK = 5000;
const MAX_HOURLY_PER_REPORT = 500;
const MAX_TIMELINE_BUCKETS = 500;
const SLICE_PART_PATTERN = /^(gemini|third_party|unknown)(:pre)?$/;
const CALL_ID_PATTERN = /^[0-9a-f]{64}$/;
const MAX_CALLS_PER_REPORT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_QUOTA_SETTINGS: QuotaSettings = {
  plan: "",
  proBaseUsd: { gemini: 120, third_party: null },
};
const PLAN_UNITS: Record<Exclude<QuotaSettings["plan"], "">, number> = {
  pro: 1,
  ultra5: 5,
  ultra20: 20,
};

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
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
     UNION
     SELECT account_key FROM usage_calls WHERE account_key != ''
     UNION
     SELECT account_key FROM account_assignments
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
     UNION
     SELECT DISTINCT member_id FROM usage_calls
     UNION
     SELECT DISTINCT member_id FROM devices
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
  const rawPart = typeof raw.slicePart === "string" ? raw.slicePart.trim() : "";
  return {
    memberId,
    memberName,
    accountKey,
    deviceId,
    deviceName,
    dateUtc,
    sessionId,
    slicePart: SLICE_PART_PATTERN.test(rawPart) ? rawPart : "",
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
    poolUsage: sanitizePoolCounters(raw.bucketUsage),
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
       total_cost_usd, session_count, models_json, bucket_usage_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
       bucket_usage_json = excluded.bucket_usage_json,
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
    JSON.stringify(bucket.poolUsage),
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
       member_id, member_name, account_key, device_id, device_name, date_utc, session_id, slice_part, model,
       request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
       total_cost_usd, quota_delta_5h_pct, quota_delta_weekly_pct, quota_deltas_json,
       first_seen_at, last_seen_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(member_id, account_key, date_utc, session_id, slice_part) DO UPDATE SET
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
    slice.slicePart,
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

function sourceKey(memberId: string, dateUtc: string, sessionId: string): string {
  return memberId + "\u0000" + dateUtc + "\u0000" + sessionId;
}

async function recomputeUsageSources(
  env: DbEnv,
  keys: Iterable<[string, string, string]>,
): Promise<void> {
  for (const [memberId, dateUtc, sessionId] of keys) {
    const row = await env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM usage_calls
          WHERE member_id = ? AND date_utc = ? AND session_id = ?) AS calls_count,
         COALESCE((SELECT SUM(request_count) FROM usage_slices
          WHERE member_id = ? AND date_utc = ? AND session_id = ? AND slice_part != ''), 0) AS split_count,
         COALESCE((SELECT SUM(request_count) FROM usage_slices
          WHERE member_id = ? AND date_utc = ? AND session_id = ? AND slice_part = ''), 0) AS legacy_count`,
    )
      .bind(
        memberId,
        dateUtc,
        sessionId,
        memberId,
        dateUtc,
        sessionId,
        memberId,
        dateUtc,
        sessionId,
      )
      .first<Record<string, unknown>>();
    const callsCount = numberValue(row?.calls_count);
    const splitCount = numberValue(row?.split_count);
    const legacyCount = numberValue(row?.legacy_count);
    if (callsCount === 0 && splitCount === 0 && legacyCount === 0) continue;
    const source =
      callsCount >= splitCount && callsCount >= legacyCount
        ? "calls"
        : splitCount >= legacyCount
          ? "split"
          : "legacy";
    await env.DB.prepare(
      `INSERT INTO usage_sources (member_id, date_utc, session_id, source)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(member_id, date_utc, session_id) DO UPDATE SET source = excluded.source`,
    )
      .bind(memberId, dateUtc, sessionId, source)
      .run();
  }
}

function upsertDeviceStatement(
  env: DbEnv,
  device: {
    memberId: string;
    memberName: string;
    deviceId: string;
    deviceName: string;
    os?: unknown;
    clientVersion?: unknown;
    problem?: unknown;
  },
  seenAt: number,
): FamilyD1PreparedStatement {
  // /api/report payloads carry no problem field: there it must survive untouched, and only
  // /api/calls (which always sends it, possibly as empty) overwrites what the device last said.
  const problemUpdate =
    device.problem === undefined
      ? "problem = devices.problem"
      : "problem = excluded.problem";
  return env.DB.prepare(
    `INSERT INTO devices (member_id, device_id, member_name, device_name, os, client_version, problem, seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(member_id, device_id) DO UPDATE SET
       member_name = excluded.member_name,
       device_name = CASE WHEN excluded.device_name != '' THEN excluded.device_name ELSE devices.device_name END,
       os = CASE WHEN excluded.os != '' THEN excluded.os ELSE devices.os END,
       client_version = excluded.client_version,
       ${problemUpdate},
       seen_at = excluded.seen_at`,
  ).bind(
    device.memberId,
    device.deviceId || "default",
    device.memberName,
    device.deviceName,
    cleanText(device.os, "", 80),
    cleanText(device.clientVersion, "", 80),
    cleanText(device.problem, "", 300),
    seenAt,
  );
}

async function loadAssignments(env: DbEnv): Promise<Map<string, string>> {
  const rows = await env.DB.prepare(
    "SELECT member_id, account_key FROM account_assignments",
  ).all<Record<string, unknown>>();
  return new Map(
    (rows.results || []).map((row) => [
      String(row.member_id || ""),
      String(row.account_key || ""),
    ]),
  );
}

function normalizeQuotaSettings(value: unknown): QuotaSettings {
  const raw =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const planRaw = cleanText(raw.plan, "", 20);
  const plan =
    planRaw === "pro" || planRaw === "ultra5" || planRaw === "ultra20"
      ? planRaw
      : "";
  const baseRaw =
    raw.proBaseUsd && typeof raw.proBaseUsd === "object" && !Array.isArray(raw.proBaseUsd)
      ? (raw.proBaseUsd as Record<string, unknown>)
      : {};
  const money = (input: unknown, fallback: number | null): number | null => {
    if (input === null) return null;
    const number = Number(input);
    return Number.isFinite(number) && number >= 0 ? number : fallback;
  };
  return {
    plan,
    proBaseUsd: {
      gemini: money(baseRaw.gemini, DEFAULT_QUOTA_SETTINGS.proBaseUsd.gemini),
      third_party: money(baseRaw.third_party, DEFAULT_QUOTA_SETTINGS.proBaseUsd.third_party),
    },
  };
}

async function loadQuotaSettings(env: DbEnv): Promise<QuotaSettings> {
  const row = await env.DB.prepare(
    "SELECT value FROM settings WHERE key = 'quota'",
  ).first<Record<string, unknown>>();
  if (!row) return DEFAULT_QUOTA_SETTINGS;
  try {
    return normalizeQuotaSettings(JSON.parse(String(row.value || "{}")));
  } catch {
    return DEFAULT_QUOTA_SETTINGS;
  }
}

async function saveQuotaSettings(env: DbEnv, value: unknown): Promise<QuotaSettings> {
  const settings = normalizeQuotaSettings(value);
  await env.DB.prepare(
    `INSERT INTO settings (key, value) VALUES ('quota', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  )
    .bind(JSON.stringify(settings))
    .run();
  return settings;
}

function sanitizePoolCounters(
  value: unknown,
): Partial<Record<PoolName, PoolCounters>> {
  const result: Partial<Record<PoolName, PoolCounters>> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  const raw = value as Record<string, unknown>;
  for (const pool of POOL_NAMES) {
    const entry = raw[pool];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const counters = entry as Record<string, unknown>;
    result[pool] = {
      requestCount: clampInteger(counters.requestCount),
      totalTokens: clampInteger(counters.totalTokens),
      totalCostUsd: clampNumber(counters.totalCostUsd, 0),
    };
  }
  return result;
}

function parsePoolCountersJson(
  value: unknown,
): Partial<Record<PoolName, PoolCounters>> {
  if (typeof value !== "string" || !value) return {};
  try {
    return sanitizePoolCounters(JSON.parse(value));
  } catch {
    return {};
  }
}

function emptyPoolUsage(): PoolUsage {
  return {
    requestCount: 0,
    totalTokens: 0,
    totalCostUsd: 0,
    sessionCount: 0,
    costSharePct: 0,
    quotaDelta5hPct: 0,
    quotaDeltaWeeklyPct: 0,
  };
}

function emptyPoolUsageMap(): PoolUsageMap {
  return {
    gemini: emptyPoolUsage(),
    third_party: emptyPoolUsage(),
    unknown: emptyPoolUsage(),
  };
}

/** Pool of a stored slice: the client-declared part wins over guessing from the model name. */
function slicePool(model: string, slicePart: string): PoolName {
  const declared = slicePart.replace(/:pre$/, "");
  if (declared === "gemini" || declared === "third_party" || declared === "unknown")
    return declared;
  return modelBucket(model);
}

/**
 * Pool counters of an hourly row. Old clients sent no split: a single-pool hour is attributed
 * to that pool, a mixed or unclassified hour stays `unknown` rather than being guessed.
 */
function hourlyPoolCounters(
  models: string[],
  totals: PoolCounters,
): Partial<Record<PoolName, PoolCounters>> {
  const pools = new Set(models.map((model) => modelBucket(model)));
  const pool: PoolName = pools.size === 1 ? Array.from(pools)[0] : "unknown";
  return { [pool]: { ...totals } };
}

function tierPeriodSeconds(tierName: string): number {
  return /five_hour|5h/.test(tierName) ? 5 * 3600 : 7 * 86400;
}

function parseResetSeconds(resetsAt: string | null): number | null {
  if (!resetsAt) return null;
  const parsed = Date.parse(resetsAt);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

/**
 * Window a tier is in *now*. A reset time in the future gives `[reset - period, reset)`. A reset
 * time that already passed means the pool reset after the snapshot was taken, so the current
 * cycle starts at that reset and nothing has been used in it yet. A tier without a reset time
 * has not been touched since its last reset (`lastKnownReset` from earlier snapshots).
 */
function resolveTierWindow(
  tier: QuotaTierInput,
  now: number,
  lastKnownReset: number | null = null,
): TierWindow {
  const period = tierPeriodSeconds(tier.name);
  const reset = parseResetSeconds(tier.resetsAt);
  if (reset !== null) {
    if (reset > now)
      return { windowStart: reset - period, windowEnd: reset, rolledOver: false };
    return { windowStart: reset, windowEnd: null, rolledOver: true };
  }
  if (lastKnownReset === null) {
    return { windowStart: null, windowEnd: null, rolledOver: false };
  }
  if (lastKnownReset > now) {
    return {
      windowStart: lastKnownReset - period,
      windowEnd: lastKnownReset,
      rolledOver: false,
    };
  }
  return { windowStart: lastKnownReset, windowEnd: null, rolledOver: false };
}

/** Latest reset time each tier had in recent snapshots, for tiers whose current snapshot has none. */
async function loadLastKnownResets(
  env: DbEnv,
  effectiveAccountKey: string,
  tierNames: string[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (tierNames.length === 0) return result;
  const params: string[] = [];
  let clause = "";
  if (effectiveAccountKey !== "all") {
    clause = "WHERE account_key = ?";
    params.push(effectiveAccountKey);
  }
  const statement = env.DB.prepare(
    `SELECT tiers_json FROM quota_snapshots ${clause}
     ORDER BY captured_at DESC, id DESC
     LIMIT 500`,
  );
  const rows = await (params.length ? statement.bind(...params) : statement).all<
    Record<string, unknown>
  >();
  const wanted = new Set(tierNames);
  for (const row of rows.results || []) {
    const parsed = parseSnapshotRow({ captured_at: 0, tiers_json: row.tiers_json });
    for (const tier of parsed?.tiers || []) {
      if (!wanted.has(tier.name) || result.has(tier.name)) continue;
      const reset = parseResetSeconds(tier.resetsAt);
      if (reset !== null) result.set(tier.name, reset);
    }
    if (result.size === wanted.size) break;
  }
  return result;
}

async function resolveTierWindows(
  env: DbEnv,
  effectiveAccountKey: string,
  tiers: QuotaTierInput[],
  now: number,
): Promise<Map<string, TierWindow>> {
  const missing = tiers.filter((tier) => parseResetSeconds(tier.resetsAt) === null);
  const lastKnown = await loadLastKnownResets(
    env,
    effectiveAccountKey,
    missing.map((tier) => tier.name),
  );
  const windows = new Map<string, TierWindow>();
  for (const tier of tiers) {
    windows.set(
      tier.name,
      resolveTierWindow(tier, now, lastKnown.get(tier.name) ?? null),
    );
  }
  return windows;
}

/** Tiers as they stand now: a tier whose reset passed is back at 0% with no running window. */
function normalizeTiersForNow(
  tiers: QuotaTierInput[],
  windows: Map<string, TierWindow>,
): QuotaTierInput[] {
  return tiers.map((tier) =>
    windows.get(tier.name)?.rolledOver
      ? { name: tier.name, utilization: 0, remainingPct: 100, resetsAt: null }
      : tier,
  );
}

/** The weekly tier that defines a pool's cycle (`agy_gemini_weekly` for Gemini when present). */
function poolWindowsFor(
  tiers: QuotaTierInput[],
  windows: Map<string, TierWindow>,
): PoolWindow[] {
  const result: PoolWindow[] = [];
  for (const pool of ["gemini", "third_party"] as const) {
    const candidates = tiers.filter(
      (tier) => tier.name.endsWith("_weekly") && tierBucket(tier.name) === pool,
    );
    const known = candidates.filter(
      (tier) => windows.get(tier.name)?.windowStart != null,
    );
    const preferred =
      known.find((tier) => tier.name === "agy_gemini_weekly") ||
      known
        .slice()
        .sort(
          (left, right) =>
            (windows.get(right.name)?.windowStart ?? 0) -
            (windows.get(left.name)?.windowStart ?? 0),
        )[0] ||
      candidates[0];
    const window = preferred ? windows.get(preferred.name) : undefined;
    result.push({
      pool,
      tierName: preferred?.name ?? null,
      windowStart: window?.windowStart ?? null,
      windowEnd: window?.windowEnd ?? null,
      resetsAt: window?.rolledOver ? null : (preferred?.resetsAt ?? null),
      rolledOver: window?.rolledOver ?? false,
    });
  }
  return result;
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

/**
 * Oldest start among the account's current weekly cycles; anything older belongs to a finished
 * cycle and is pruned. A cycle whose reset already passed starts at that reset, so stored data
 * is cleared on schedule even when no fresh snapshot arrived. A weekly tier whose cycle start is
 * unknown keeps at least the last seven days.
 */
async function currentCycleCutoffForAccount(
  env: DbEnv,
  accountKey: string,
  latestTiers: QuotaTierInput[] | undefined,
  now: number,
): Promise<number | null> {
  const weekly = (latestTiers || []).filter((tier) =>
    tier.name.endsWith("_weekly"),
  );
  if (weekly.length === 0) return null;
  const windows = await resolveTierWindows(env, accountKey, weekly, now);
  const starts = weekly.map((tier) => {
    const start = windows.get(tier.name)?.windowStart;
    return typeof start === "number" ? start : now - 7 * 86400;
  });
  return Math.min(...starts);
}

async function pruneExpiredCycleData(
  env: DbEnv,
  accountKey: string,
  cycleCutoff: number,
): Promise<void> {
  const sentinel = await env.DB.prepare(
    `SELECT id FROM quota_snapshots
     WHERE account_key = ? AND captured_at < ?
     ORDER BY captured_at DESC, id DESC
     LIMIT 1`,
  )
    .bind(accountKey, cycleCutoff)
    .first<Record<string, unknown>>();
  const statements: FamilyD1PreparedStatement[] = [];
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

async function handleCalls(request: Request, env: DbEnv): Promise<Response> {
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
  if (!identity.memberId) return json({ error: "memberId_required" }, 400);
  const rawCalls = Array.isArray(payload.calls) ? payload.calls : [];
  if (rawCalls.length > MAX_CALLS_PER_REPORT) {
    return json({ error: "too_many_calls" }, 400);
  }
  const now = nowSeconds();
  await upsertDeviceStatement(
    env,
    {
      memberId: identity.memberId,
      memberName: identity.memberName,
      deviceId: identity.deviceId,
      deviceName: identity.deviceName,
      os: payload.os,
      clientVersion: payload.clientVersion,
      problem: payload.problem,
    },
    now,
  ).run();

  const sentAt = Number(payload.sentAt);
  const skew =
    Number.isFinite(sentAt) && Math.abs(now - sentAt) > 30 ? now - sentAt : 0;
  const statements: FamilyD1PreparedStatement[] = [];
  const batchIds: string[] = [];
  let rejectedCalls = 0;
  for (const value of rawCalls) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      rejectedCalls += 1;
      continue;
    }
    const raw = value as Record<string, unknown>;
    const id = typeof raw.id === "string" ? raw.id : "";
    const tsRaw = Number(raw.ts);
    const numericFields = [
      raw.inputTokens,
      raw.outputTokens,
      raw.cacheReadTokens,
      raw.cacheCreationTokens,
      raw.totalCostUsd,
    ].map((entry) => Number(entry));
    if (
      !CALL_ID_PATTERN.test(id) ||
      !Number.isFinite(tsRaw) ||
      tsRaw <= 1_577_836_800 ||
      tsRaw >= now + 86400 ||
      numericFields.some((entry) => !Number.isFinite(entry) || entry < 0)
    ) {
      rejectedCalls += 1;
      continue;
    }
    const ts = Math.floor(tsRaw + skew);
    const dateUtc = new Date(ts * 1000).toISOString().slice(0, 10);
    const sessionId = cleanText(raw.sessionId, "", 200);
    const model = cleanText(raw.model, "unknown", 200);
    const accountKey =
      raw.accountKey === null || raw.accountKey === undefined
        ? ""
        : normalizeKey(raw.accountKey);
    statements.push(
      env.DB.prepare(
        `INSERT INTO usage_calls (
           member_id, call_id, member_name, account_key, device_id, device_name,
           ts, date_utc, session_id, model, pool,
           input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
           total_cost_usd, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(member_id, call_id) DO UPDATE SET
           member_name = excluded.member_name,
           account_key = CASE WHEN excluded.account_key != '' THEN excluded.account_key ELSE usage_calls.account_key END,
           device_id = excluded.device_id,
           device_name = CASE WHEN excluded.device_name != '' THEN excluded.device_name ELSE usage_calls.device_name END,
           session_id = excluded.session_id,
           model = excluded.model,
           pool = excluded.pool,
           input_tokens = excluded.input_tokens,
           output_tokens = excluded.output_tokens,
           cache_read_tokens = excluded.cache_read_tokens,
           cache_creation_tokens = excluded.cache_creation_tokens,
           total_cost_usd = excluded.total_cost_usd,
           updated_at = excluded.updated_at`,
      ).bind(
        identity.memberId,
        id,
        identity.memberName,
        accountKey,
        identity.deviceId,
        identity.deviceName,
        ts,
        dateUtc,
        sessionId,
        model,
        modelBucket(model),
        Math.floor(numericFields[0]),
        Math.floor(numericFields[1]),
        Math.floor(numericFields[2]),
        Math.floor(numericFields[3]),
        numericFields[4],
        now,
      ),
    );
    batchIds.push(id);
  }
  if (statements.length > 0) {
    // A conflicting row keeps its originally stored ts/date_utc, so recompute keys must come
    // from what is actually stored after the upsert, not from the incoming (possibly
    // skew-shifted) values; the previous key is included when the session moved.
    // D1 allows at most 100 bind parameters per query, so the id list is read in chunks.
    const readStoredKeys = async (): Promise<Array<Record<string, unknown>>> => {
      const rows: Array<Record<string, unknown>> = [];
      for (let offset = 0; offset < batchIds.length; offset += 90) {
        const chunk = batchIds.slice(offset, offset + 90);
        const placeholders = chunk.map(() => "?").join(", ");
        const result = await env.DB.prepare(
          `SELECT call_id, date_utc, session_id FROM usage_calls
           WHERE member_id = ? AND call_id IN (${placeholders})`,
        )
          .bind(identity.memberId, ...chunk)
          .all<Record<string, unknown>>();
        rows.push(...(result.results || []));
      }
      return rows;
    };
    const previousKeys = new Map<string, string>();
    for (const row of await readStoredKeys()) {
      previousKeys.set(
        String(row.call_id || ""),
        sourceKey(
          identity.memberId,
          String(row.date_utc || ""),
          String(row.session_id || ""),
        ),
      );
    }
    await env.DB.batch(statements);
    const storedRows = await readStoredKeys();
    const touched = new Map<string, [string, string, string]>();
    for (const row of storedRows) {
      const dateUtcStored = String(row.date_utc || "");
      const sessionIdStored = String(row.session_id || "");
      const key = sourceKey(identity.memberId, dateUtcStored, sessionIdStored);
      touched.set(key, [identity.memberId, dateUtcStored, sessionIdStored]);
      const previous = previousKeys.get(String(row.call_id || ""));
      if (previous && previous !== key) {
        const [, previousDate, previousSession] = previous.split("\u0000");
        touched.set(previous, [identity.memberId, previousDate, previousSession]);
      }
    }
    await recomputeUsageSources(env, touched.values());
  }
  return json({
    ok: true,
    acceptedCalls: statements.length,
    rejectedCalls,
  });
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
  const cycleCutoff = await currentCycleCutoffForAccount(
    env,
    accountKey,
    incomingTiers.length ? incomingTiers : latestBeforeReport?.tiers,
    now,
  );
  const sanitizedSlices = rawSlices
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
    .filter((slice): slice is UsageSliceInput => !!slice);
  const statements = sanitizedSlices.map((slice) =>
    upsertSliceStatement(env, slice, now),
  );
  await upsertDeviceStatement(
    env,
    {
      memberId,
      memberName,
      deviceId,
      deviceName,
      os: payload.os,
      clientVersion: payload.clientVersion,
      problem: payload.problem,
    },
    now,
  ).run();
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
    .map((bucket) => upsertHourlyStatement(env, bucket, now));
  if (hourlyStatements.length > 0) {
    await env.DB.batch(hourlyStatements);
  }
  if (statements.length > 0) {
    await env.DB.batch(statements);
    const touched = new Map<string, [string, string, string]>();
    for (const slice of sanitizedSlices) {
      touched.set(sourceKey(slice.memberId, slice.dateUtc, slice.sessionId), [
        slice.memberId,
        slice.dateUtc,
        slice.sessionId,
      ]);
    }
    await recomputeUsageSources(env, touched.values());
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

function isThirdPartyTier(tierName: string): boolean {
  return /third_party|claude|gpt/.test(tierName);
}

function tierBucket(tierName: string): "gemini" | "third_party" {
  return isThirdPartyTier(tierName) ? "third_party" : "gemini";
}

/**
 * Rows that draw from a tier's pool inside its current window. Rows of the other pool never
 * count; unclassified rows are only used when the pool has no classified rows at all.
 */
function shareRowsForTierWindow(
  rows: SliceActivityRow[],
  tierName: string,
  windowStart: number,
  windowEnd: number | null,
): SliceActivityRow[] {
  const rowsInWindow = rows.filter(
    (row) =>
      row.lastSeenAt >= windowStart &&
      (windowEnd === null || row.lastSeenAt < windowEnd),
  );
  const bucket = tierBucket(tierName);
  const bucketRows = rowsInWindow.filter((row) => row.pool === bucket);
  const unknownRows = rowsInWindow.filter((row) => row.pool === "unknown");
  return bucketRows.length > 0 ? bucketRows : unknownRows;
}

/**
 * Pool a model draws from. Names that identify neither pool stay `unknown` so they are never
 * silently charged to Gemini or Claude/GPT.
 */
function modelBucket(model: string): PoolName {
  const normalized = model.trim().toLowerCase();
  if (!normalized || normalized === "unknown") return "unknown";
  if (/claude|gpt|sonnet|opus|haiku|anthropic|openai/.test(normalized))
    return "third_party";
  if (normalized.includes("gemini") || normalized.includes("orchestrator"))
    return "gemini";
  return "unknown";
}

/**
 * Carbon drains the shared quota three times as fast as its API price suggests. The weight is
 * applied when usage is read, so stored costs stay raw and older usage is weighted as well.
 */
const CARBON_QUOTA_WEIGHT = 3;

function quotaCostWeight(model: string): number {
  return /carbon/i.test(model) ? CARBON_QUOTA_WEIGHT : 1;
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
  minDateUtc: string | null,
  minLastSeenAt: number | null,
  mergeMap: Map<string, MemberMergeRule>,
  boundaries: number[],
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
       GROUP_CONCAT(bucket_usage_json, char(31)) AS bucket_usage_jsons,
       account_key
     FROM usage_hourly
     ${hourlyClause}
     GROUP BY bucket_start, member_id, device_id, account_key
     ORDER BY bucket_start ASC`,
  )
    .bind(...hourlyParams)
    .all<Record<string, unknown>>();
  const hourlyCandidates: UsageActivityRow[] = (hourlyRows.results || []).map((row) => {
    const sourceMemberId = String(row.member_id || "");
    const resolved = resolveMemberIdentity(
      sourceMemberId,
      String(row.member_name || sourceMemberId),
      mergeMap,
    );
    const models = Array.from(
      new Set(
        String(row.models_jsons || "")
          .split("\u001f")
          .flatMap((part) => parseModelsJson(part)),
      ),
    ).slice(0, 12);
    // Buckets carry no per-model cost, so only an hour that used nothing but Carbon is weighted.
    const costWeight = models.length ? Math.min(...models.map(quotaCostWeight)) : 1;
    const totals: PoolCounters = {
      requestCount: numberValue(row.request_count),
      totalTokens:
        numberValue(row.input_tokens) +
        numberValue(row.output_tokens) +
        numberValue(row.cache_read_tokens) +
        numberValue(row.cache_creation_tokens),
      totalCostUsd: numberValue(row.total_cost_usd) * costWeight,
    };
    // Old clients send no per-pool split, so whatever the declared splits do not cover
    // is attributed from the model names.
    const declared: Partial<Record<PoolName, PoolCounters>> = {};
    for (const part of String(row.bucket_usage_jsons || "").split("\u001f")) {
      for (const [pool, counters] of Object.entries(parsePoolCountersJson(part))) {
        const target = (declared[pool as PoolName] ||= {
          requestCount: 0,
          totalTokens: 0,
          totalCostUsd: 0,
        });
        target.requestCount += counters.requestCount;
        target.totalTokens += counters.totalTokens;
        target.totalCostUsd += counters.totalCostUsd * costWeight;
      }
    }
    const declaredValues = Object.values(declared);
    const residual: PoolCounters = {
      requestCount: Math.max(
        0,
        totals.requestCount -
          declaredValues.reduce((sum, entry) => sum + entry.requestCount, 0),
      ),
      totalTokens: Math.max(
        0,
        totals.totalTokens -
          declaredValues.reduce((sum, entry) => sum + entry.totalTokens, 0),
      ),
      totalCostUsd: Math.max(
        0,
        totals.totalCostUsd -
          declaredValues.reduce((sum, entry) => sum + entry.totalCostUsd, 0),
      ),
    };
    const poolUsage = { ...declared };
    if (
      residual.requestCount > 0 ||
      residual.totalTokens > 0 ||
      residual.totalCostUsd > 0.0000001
    ) {
      for (const [pool, counters] of Object.entries(
        hourlyPoolCounters(models, residual),
      )) {
        const target = (poolUsage[pool as PoolName] ||= {
          requestCount: 0,
          totalTokens: 0,
          totalCostUsd: 0,
        });
        target.requestCount += counters.requestCount;
        target.totalTokens += counters.totalTokens;
        target.totalCostUsd += counters.totalCostUsd;
      }
    }
    return {
      memberId: resolved.memberId,
      sourceMemberId,
      accountKey: String(row.account_key || ""),
      memberName: resolved.memberName,
      deviceId: String(row.device_id || "default"),
      deviceName: String(row.device_name || ""),
      bucketStart: numberValue(row.bucket_start),
      requestCount: numberValue(row.request_count),
      inputTokens: numberValue(row.input_tokens),
      outputTokens: numberValue(row.output_tokens),
      cacheReadTokens: numberValue(row.cache_read_tokens),
      cacheCreationTokens: numberValue(row.cache_creation_tokens),
      totalCostUsd: totals.totalCostUsd,
      sessionCount: numberValue(row.session_count),
      models,
      poolUsage,
      lastSeenAt: numberValue(row.bucket_start) + 3599,
      source: "hourly",
    };
  });

  // Per-call rows aggregated per hour. After a client upgrade the same hours exist twice in
  // usage_hourly (legacy device 'default' plus the new uuid device), so the winner among
  // calls / named-device hourly / 'default' hourly is picked per (member, account, hour)
  // below instead of summing everything. The comparison uses full-hour counts; the exact
  // window bounds (which only differ inside the first and last partial hour) are applied to
  // the counters that are emitted when calls win. Numeric bounds are server-computed
  // integers, inlined so the CASE expressions do not multiply the bind parameters.
  const scanStart = Math.floor(tlMinBucket);
  const scanEnd = Math.floor((tlMaxTs - 1) / 3600) * 3600 + 3600;
  const exactStart =
    useHourlyRange && windowStart !== null ? Math.floor(windowStart) : scanStart;
  const exactEnd =
    useHourlyRange && windowEnd !== null ? Math.floor(windowEnd) : scanEnd;
  const exactCase = `CASE WHEN c.ts >= ${exactStart} AND c.ts < ${exactEnd}`;
  const effectiveAccount = `CASE WHEN c.account_key != '' THEN c.account_key ELSE COALESCE(aa.account_key, '') END`;
  const callRowsParams: Array<string | number> = [];
  let callsAccountFilter = "";
  if (effectiveAccountKey !== "all") {
    callsAccountFilter = " AND eff_account = ?";
    callRowsParams.push(effectiveAccountKey);
  }
  const callsRowsResult = await env.DB.prepare(
    `SELECT bucket_start, member_id, MAX(member_name) AS member_name, eff_account AS account_key,
       device_id, MAX(device_name) AS device_name, model, pool,
       COUNT(*) AS full_request_count,
       SUM(${exactCase} THEN 1 ELSE 0 END) AS ex_request_count,
       SUM(${exactCase} THEN c.input_tokens ELSE 0 END) AS ex_input_tokens,
       SUM(${exactCase} THEN c.output_tokens ELSE 0 END) AS ex_output_tokens,
       SUM(${exactCase} THEN c.cache_read_tokens ELSE 0 END) AS ex_cache_read_tokens,
       SUM(${exactCase} THEN c.cache_creation_tokens ELSE 0 END) AS ex_cache_creation_tokens,
       SUM(${exactCase} THEN c.total_cost_usd ELSE 0 END) AS ex_total_cost_usd,
       COUNT(DISTINCT ${exactCase} THEN c.session_id END) AS ex_session_count,
       MAX(${exactCase} THEN c.ts ELSE 0 END) AS ex_last_seen_at
     FROM (
       SELECT c.*, ${effectiveAccount} AS eff_account,
         CAST(c.ts / 3600 AS INTEGER) * 3600 AS bucket_start
       FROM usage_calls c
       LEFT JOIN account_assignments aa ON aa.member_id = c.member_id
       WHERE c.ts >= ${scanStart} AND c.ts < ${scanEnd}
     ) c
     WHERE eff_account != ''${callsAccountFilter}
     GROUP BY bucket_start, member_id, eff_account, device_id, model, pool`,
  );
  const callsRowsRaw = await (
    callRowsParams.length
      ? callsRowsResult.bind(...callRowsParams)
      : callsRowsResult
  ).all<Record<string, unknown>>();

  interface CallsGroup {
    key: string;
    row: UsageActivityRow;
    fullRequestCount: number;
    exactRequestCount: number;
  }
  const callsGroups: CallsGroup[] = [];
  const callsReportedKeys = new Set<string>();
  for (const row of callsRowsRaw.results || []) {
    const sourceMemberId = String(row.member_id || "");
    const resolved = resolveMemberIdentity(
      sourceMemberId,
      String(row.member_name || sourceMemberId),
      mergeMap,
    );
    const deviceId = String(row.device_id || "default");
    callsReportedKeys.add(sourceMemberId + "\u0000" + deviceId);
    const accountKey = String(row.account_key || "");
    const bucketStart = numberValue(row.bucket_start);
    const exactRequestCount = numberValue(row.ex_request_count);
    const inputTokens = numberValue(row.ex_input_tokens);
    const outputTokens = numberValue(row.ex_output_tokens);
    const cacheReadTokens = numberValue(row.ex_cache_read_tokens);
    const cacheCreationTokens = numberValue(row.ex_cache_creation_tokens);
    const totalCostUsd =
      numberValue(row.ex_total_cost_usd) * quotaCostWeight(String(row.model || ""));
    const storedPool = String(row.pool || "");
    const pool: PoolName =
      storedPool === "gemini" || storedPool === "third_party" || storedPool === "unknown"
        ? storedPool
        : modelBucket(String(row.model || "unknown"));
    const totalTokens =
      inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens;
    callsGroups.push({
      key: resolved.memberId + "\u0000" + accountKey + "\u0000" + bucketStart,
      fullRequestCount: numberValue(row.full_request_count),
      exactRequestCount,
      row: {
        memberId: resolved.memberId,
        sourceMemberId,
        accountKey,
        memberName: resolved.memberName,
        deviceId,
        deviceName: String(row.device_name || ""),
        bucketStart,
        requestCount: exactRequestCount,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
        totalCostUsd,
        sessionCount: numberValue(row.ex_session_count),
        models: [String(row.model || "unknown")],
        poolUsage: {
          [pool]: {
            requestCount: exactRequestCount,
            totalTokens,
            totalCostUsd,
          },
        },
        lastSeenAt: numberValue(row.ex_last_seen_at) || bucketStart + 3599,
        source: "calls",
      },
    });
  }

  // Three-way resolution per (member, account, hour): calls vs. summed hourly of named
  // devices vs. hourly of device 'default'. Most requests wins, ties calls > named > default.
  interface HourBucketCandidates {
    calls: CallsGroup[];
    callsCount: number;
    named: UsageActivityRow[];
    namedCount: number;
    legacy: UsageActivityRow[];
    legacyCount: number;
  }
  const candidatesByKey = new Map<string, HourBucketCandidates>();
  const candidatesFor = (key: string): HourBucketCandidates => {
    let entry = candidatesByKey.get(key);
    if (!entry) {
      entry = {
        calls: [],
        callsCount: 0,
        named: [],
        namedCount: 0,
        legacy: [],
        legacyCount: 0,
      };
      candidatesByKey.set(key, entry);
    }
    return entry;
  };
  for (const group of callsGroups) {
    const entry = candidatesFor(group.key);
    entry.calls.push(group);
    entry.callsCount += group.fullRequestCount;
  }
  for (const row of hourlyCandidates) {
    const key = row.memberId + "\u0000" + row.accountKey + "\u0000" + row.bucketStart;
    const entry = candidatesFor(key);
    if (row.deviceId === "default") {
      entry.legacy.push(row);
      entry.legacyCount += row.requestCount;
    } else {
      entry.named.push(row);
      entry.namedCount += row.requestCount;
    }
  }
  const rows: UsageActivityRow[] = [];
  for (const entry of candidatesByKey.values()) {
    if (entry.callsCount >= entry.namedCount && entry.callsCount >= entry.legacyCount) {
      for (const group of entry.calls) {
        if (group.exactRequestCount > 0) rows.push(group.row);
      }
    } else if (entry.namedCount >= entry.legacyCount) {
      rows.push(...entry.named);
    } else {
      rows.push(...entry.legacy);
    }
  }

  const fallbackMinLastSeenAt =
    useHourlyRange && windowStart !== null ? windowStart : minLastSeenAt;
  const fallbackMinDateUtc = useHourlyRange ? null : minDateUtc;
  const fallbackRows = await loadSliceRows(
    env,
    effectiveAccountKey,
    fallbackMinDateUtc,
    fallbackMinLastSeenAt,
    mergeMap,
    boundaries,
  );
  for (const row of fallbackRows) {
    const sourceMemberId = row.sourceMemberId;
    const deviceId = row.deviceId || "default";
    if (
      !sourceMemberId ||
      hourlyReportedKeys.has(sourceMemberId + "\u0000" + deviceId) ||
      callsReportedKeys.has(sourceMemberId + "\u0000" + deviceId)
    )
      continue;
    const lastSeenAt = row.lastSeenAt;
    const bucketStart = Math.floor(lastSeenAt / 3600) * 3600;
    if (bucketStart < tlMinBucket || bucketStart >= tlMaxTs) continue;
    const resolved = {
      memberId: row.memberId,
      memberName: row.memberName,
    };
    rows.push({
      memberId: resolved.memberId,
      sourceMemberId,
      accountKey: row.accountKey,
      memberName: resolved.memberName,
      deviceId,
      deviceName: row.deviceName,
      bucketStart,
      requestCount: row.requestCount,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      cacheReadTokens: row.cacheReadTokens,
      cacheCreationTokens: row.cacheCreationTokens,
      totalCostUsd: row.totalCostUsd,
      sessionCount: 1,
      models: [row.model || "unknown"].filter(Boolean),
      poolUsage: {
        [row.pool]: {
          requestCount: row.requestCount,
          totalTokens: totalTokensOf(row),
          totalCostUsd: row.totalCostUsd,
        },
      },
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
    poolUsage: emptyPoolUsageMap(),
  };
}

function addPoolCounters(
  target: PoolUsageMap,
  pool: PoolName,
  counters: PoolCounters,
): void {
  target[pool].requestCount += counters.requestCount;
  target[pool].totalTokens += counters.totalTokens;
  target[pool].totalCostUsd += counters.totalCostUsd;
}

function finalizePoolShares(
  familyPools: PoolUsageMap,
  members: SummaryMember[],
): void {
  for (const member of members) {
    for (const pool of POOL_NAMES) {
      const total = familyPools[pool].totalCostUsd;
      member.poolUsage[pool].costSharePct =
        total > 0 ? (member.poolUsage[pool].totalCostUsd / total) * 100 : 0;
    }
  }
  for (const pool of POOL_NAMES) {
    familyPools[pool].costSharePct =
      familyPools[pool].totalCostUsd > 0 ? 100 : 0;
  }
}

function emptyFamilyTotals(): FamilyTotals {
  return {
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
}

function sumTierDeltas(
  deltas: Record<string, number>,
  pool: PoolName,
  suffix: "_weekly" | "_five_hour",
): number {
  let total = 0;
  for (const [tierName, value] of Object.entries(deltas)) {
    if (!tierName.endsWith(suffix)) continue;
    if (pool !== "unknown" && tierBucket(tierName) !== pool) continue;
    total += value;
  }
  return total;
}

async function loadSliceRows(
  env: DbEnv,
  accountKey: string,
  minDateUtc: string | null,
  minLastSeenAt: number | null,
  mergeMap: Map<string, MemberMergeRule>,
  boundaries: number[],
): Promise<SliceActivityRow[]> {
  const selectedSliceSource = `COALESCE(src.source, CASE WHEN u.slice_part = '' THEN 'legacy' ELSE 'split' END)`;
  const sliceConditions = [
    `((${selectedSliceSource} = 'split' AND u.slice_part != '') OR (${selectedSliceSource} = 'legacy' AND u.slice_part = ''))`,
    "u.account_key != ''",
  ];
  const sliceParams: Array<string | number> = [];
  if (accountKey !== "all") {
    sliceConditions.push("u.account_key = ?");
    sliceParams.push(accountKey);
  }
  if (minLastSeenAt !== null) {
    sliceConditions.push("u.last_seen_at >= ?");
    sliceParams.push(minLastSeenAt);
  } else if (minDateUtc) {
    sliceConditions.push("u.date_utc >= ?");
    sliceParams.push(minDateUtc);
  }

  // Calls are aggregated in SQL: grouping by the segment expression (how many window
  // boundaries the timestamp has passed) keeps every resulting row entirely on one side of
  // each boundary, so the exact per-pool and per-tier-window filters downstream stay exact
  // even though each row now covers many calls. Boundaries are integers produced server-side,
  // never user input, so inlining them into the expression is safe.
  const uniqueBoundaries = Array.from(new Set(boundaries))
    .filter((boundary) => Number.isFinite(boundary) && boundary > 0)
    .map((boundary) => Math.floor(boundary))
    .sort((left, right) => left - right);
  const segmentExpr = uniqueBoundaries.length
    ? uniqueBoundaries.map((boundary) => `(c.ts >= ${boundary})`).join(" + ")
    : "0";
  const effectiveAccount = `CASE WHEN c.account_key != '' THEN c.account_key ELSE COALESCE(aa.account_key, '') END`;
  const callConditions: string[] = [];
  const callParams: Array<string | number> = [];
  if (minLastSeenAt !== null) {
    callConditions.push("c.ts >= ?");
    callParams.push(minLastSeenAt);
  } else if (minDateUtc) {
    callConditions.push("c.date_utc >= ?");
    callParams.push(minDateUtc);
  }
  const callsInnerWhere = callConditions.length
    ? "WHERE " + callConditions.join(" AND ")
    : "";
  const aggregatedCalls = `
    SELECT member_id, MAX(member_name) AS member_name, eff_account AS account_key,
      device_id, MAX(device_name) AS device_name, date_utc, session_id, pool, model,
      COUNT(*) AS request_count,
      COALESCE(SUM(input_tokens), 0) AS input_tokens,
      COALESCE(SUM(output_tokens), 0) AS output_tokens,
      COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
      COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
      COALESCE(SUM(total_cost_usd), 0) AS total_cost_usd,
      MIN(ts) AS first_seen_at,
      MAX(ts) AS last_seen_at
    FROM (
      SELECT c.*, ${effectiveAccount} AS eff_account, (${segmentExpr}) AS segment
      FROM usage_calls c
      JOIN usage_sources csrc ON csrc.member_id = c.member_id AND csrc.date_utc = c.date_utc AND csrc.session_id = c.session_id AND csrc.source = 'calls'
      LEFT JOIN account_assignments aa ON aa.member_id = c.member_id
      ${callsInnerWhere}
    )
    WHERE eff_account != ''${accountKey !== "all" ? " AND eff_account = ?" : ""}
    GROUP BY member_id, eff_account, device_id, date_utc, session_id, model, pool, segment
  `;
  const callsFilterParams: Array<string | number> = [...callParams];
  if (accountKey !== "all") callsFilterParams.push(accountKey);

  const usageRowsSql = `
    SELECT u.member_id, u.member_name, u.account_key, u.device_id, u.device_name, u.date_utc, u.session_id, u.slice_part,
      u.model, u.request_count, u.input_tokens, u.output_tokens, u.cache_read_tokens, u.cache_creation_tokens,
      u.total_cost_usd, u.quota_delta_5h_pct, u.quota_delta_weekly_pct, u.quota_deltas_json,
      u.first_seen_at, u.last_seen_at, 0 AS from_calls
    FROM usage_slices u
    LEFT JOIN usage_sources src ON src.member_id = u.member_id AND src.date_utc = u.date_utc AND src.session_id = u.session_id
    WHERE ${sliceConditions.join(" AND ")}
    UNION ALL
    SELECT member_id, member_name, account_key, device_id, device_name, date_utc, session_id, pool AS slice_part,
      model, request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
      total_cost_usd, 0 AS quota_delta_5h_pct, 0 AS quota_delta_weekly_pct, '' AS quota_deltas_json,
      first_seen_at, last_seen_at, 1 AS from_calls
    FROM (${aggregatedCalls})
  `;
  const statement = env.DB.prepare(
    `SELECT member_id, member_name, account_key, device_id, device_name, date_utc, session_id, slice_part,
       model, request_count, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
       total_cost_usd, quota_delta_5h_pct, quota_delta_weekly_pct, quota_deltas_json,
       first_seen_at, last_seen_at, from_calls
     FROM (${usageRowsSql})`,
  );
  const allParams = [...sliceParams, ...callsFilterParams];
  const result = await (allParams.length ? statement.bind(...allParams) : statement).all<
    Record<string, unknown>
  >();
  const rows = result.results || [];

  // Quota deltas only exist on split slices. When the calls source wins, the slices of the
  // same session still carry the measured deltas: they are summed per member/date/session/pool
  // here and attached below to the first matching aggregated row, so they surface exactly once.
  const deltaConditions = [
    "s.slice_part != ''",
    "src.source = 'calls'",
  ];
  const deltaParams: Array<string | number> = [];
  if (minLastSeenAt !== null) {
    deltaConditions.push("s.last_seen_at >= ?");
    deltaParams.push(minLastSeenAt);
  } else if (minDateUtc) {
    deltaConditions.push("s.date_utc >= ?");
    deltaParams.push(minDateUtc);
  }
  const deltaRows = await env.DB.prepare(
    `SELECT s.member_id, s.date_utc, s.session_id,
       CASE WHEN s.slice_part LIKE 'gemini%' THEN 'gemini'
            WHEN s.slice_part LIKE 'third_party%' THEN 'third_party'
            ELSE 'unknown' END AS pool,
       COALESCE(SUM(s.quota_delta_5h_pct), 0) AS quota_delta_5h_pct,
       COALESCE(SUM(s.quota_delta_weekly_pct), 0) AS quota_delta_weekly_pct,
       GROUP_CONCAT(s.quota_deltas_json, char(31)) AS quota_deltas_json
     FROM usage_slices s
     JOIN usage_sources src ON src.member_id = s.member_id AND src.date_utc = s.date_utc AND src.session_id = s.session_id
     WHERE ${deltaConditions.join(" AND ")}
     GROUP BY s.member_id, s.date_utc, s.session_id, pool`,
  );
  const deltaResult = await (
    deltaParams.length ? deltaRows.bind(...deltaParams) : deltaRows
  ).all<Record<string, unknown>>();
  const deltasByKey = new Map<
    string,
    { q5: number; qw: number; json: string }
  >();
  for (const row of deltaResult.results || []) {
    const key = [
      String(row.member_id || ""),
      String(row.date_utc || ""),
      String(row.session_id || ""),
      String(row.pool || "unknown"),
    ].join("\u0000");
    const existing = deltasByKey.get(key);
    const json = String(row.quota_deltas_json || "");
    if (existing) {
      existing.q5 += numberValue(row.quota_delta_5h_pct);
      existing.qw += numberValue(row.quota_delta_weekly_pct);
      if (json) existing.json = existing.json ? existing.json + "\u001f" + json : json;
    } else {
      deltasByKey.set(key, {
        q5: numberValue(row.quota_delta_5h_pct),
        qw: numberValue(row.quota_delta_weekly_pct),
        json,
      });
    }
  }
  // One key can yield several aggregated rows (per device, model or boundary segment). The
  // delta goes to the latest of them: the first row could be a pre-reset segment, and a delta
  // attached there would be filtered out of the very cycle window it was measured in.
  const deltaTargetIndex = new Map<string, number>();
  rows.forEach((row, index) => {
    if (numberValue(row.from_calls) !== 1) return;
    const key = [
      String(row.member_id || ""),
      String(row.date_utc || ""),
      String(row.session_id || ""),
      slicePool(String(row.model || "unknown"), String(row.slice_part || "")),
    ].join("\u0000");
    const existing = deltaTargetIndex.get(key);
    if (
      existing === undefined ||
      numberValue(row.last_seen_at) >= numberValue(rows[existing].last_seen_at)
    ) {
      deltaTargetIndex.set(key, index);
    }
  });

  return rows.map((row, index) => {
    const sourceMemberId = String(row.member_id || "");
    const resolved = resolveMemberIdentity(
      sourceMemberId,
      String(row.member_name || sourceMemberId),
      mergeMap,
    );
    const model = String(row.model || "unknown");
    const pool = slicePool(model, String(row.slice_part || ""));
    let quotaDelta5hPct = numberValue(row.quota_delta_5h_pct);
    let quotaDeltaWeeklyPct = numberValue(row.quota_delta_weekly_pct);
    let quotaDeltas = mergeQuotaDeltas(row.quota_deltas_json);
    if (numberValue(row.from_calls) === 1) {
      const key = [
        sourceMemberId,
        String(row.date_utc || ""),
        String(row.session_id || ""),
        pool,
      ].join("\u0000");
      if (deltaTargetIndex.get(key) === index) {
        const delta = deltasByKey.get(key);
        if (delta) {
          quotaDelta5hPct = delta.q5;
          quotaDeltaWeeklyPct = delta.qw;
          quotaDeltas = mergeQuotaDeltas(delta.json);
        }
      }
    }
    return {
      memberId: resolved.memberId,
      sourceMemberId,
      memberName: resolved.memberName,
      accountKey: String(row.account_key || ""),
      deviceId: String(row.device_id || "default"),
      deviceName: String(row.device_name || ""),
      sessionId: String(row.session_id || ""),
      model,
      pool,
      requestCount: numberValue(row.request_count),
      inputTokens: numberValue(row.input_tokens),
      outputTokens: numberValue(row.output_tokens),
      cacheReadTokens: numberValue(row.cache_read_tokens),
      cacheCreationTokens: numberValue(row.cache_creation_tokens),
      totalCostUsd: numberValue(row.total_cost_usd) * quotaCostWeight(model),
      quotaDelta5hPct,
      quotaDeltaWeeklyPct,
      quotaDeltas,
      firstSeenAt: numberValue(row.first_seen_at),
      lastSeenAt: numberValue(row.last_seen_at),
    };
  });
}

/**
 * Member totals from slice rows. Each pool keeps its own costs, sessions and quota deltas; a
 * slice's quota deltas only count toward the pool of the tier they were measured on.
 */
function aggregateMembersFromSlices(rows: SliceActivityRow[]): {
  familyTotal: FamilyTotals;
  familyPools: PoolUsageMap;
  members: SummaryMember[];
} {
  const familyTotal = emptyFamilyTotals();
  const familyPools = emptyPoolUsageMap();
  const familySessions: Record<PoolName, Set<string>> = {
    gemini: new Set(),
    third_party: new Set(),
    unknown: new Set(),
  };
  const byMember = new Map<
    string,
    {
      member: SummaryMember;
      sessions: Set<string>;
      poolSessions: Record<PoolName, Set<string>>;
      deviceSessions: Map<string, Set<string>>;
    }
  >();
  for (const row of rows) {
    const tokens = totalTokensOf(row);
    familyTotal.requestCount += row.requestCount;
    familyTotal.inputTokens += row.inputTokens;
    familyTotal.outputTokens += row.outputTokens;
    familyTotal.cacheReadTokens += row.cacheReadTokens;
    familyTotal.cacheCreationTokens += row.cacheCreationTokens;
    familyTotal.totalCostUsd += row.totalCostUsd;
    familyTotal.quotaDelta5hPct += row.quotaDelta5hPct;
    familyTotal.quotaDeltaWeeklyPct += row.quotaDeltaWeeklyPct;
    const counters = {
      requestCount: row.requestCount,
      totalTokens: tokens,
      totalCostUsd: row.totalCostUsd,
    };
    addPoolCounters(familyPools, row.pool, counters);
    const sessionKey = row.sourceMemberId + "\u0000" + row.sessionId;
    familySessions[row.pool].add(sessionKey);
    const weeklyDelta = sumTierDeltas(row.quotaDeltas, row.pool, "_weekly");
    const fiveHourDelta = sumTierDeltas(row.quotaDeltas, row.pool, "_five_hour");
    familyPools[row.pool].quotaDeltaWeeklyPct += weeklyDelta;
    familyPools[row.pool].quotaDelta5hPct += fiveHourDelta;

    let entry = byMember.get(row.memberId);
    if (!entry) {
      entry = {
        member: createSummaryMemberShell(row.memberId, row.memberName),
        sessions: new Set(),
        poolSessions: { gemini: new Set(), third_party: new Set(), unknown: new Set() },
        deviceSessions: new Map(),
      };
      byMember.set(row.memberId, entry);
    }
    const member = entry.member;
    member.memberName = row.memberName || member.memberName;
    if (row.accountKey && !member.accountKeys.includes(row.accountKey))
      member.accountKeys.push(row.accountKey);
    member.requestCount += row.requestCount;
    member.inputTokens += row.inputTokens;
    member.outputTokens += row.outputTokens;
    member.cacheReadTokens += row.cacheReadTokens;
    member.cacheCreationTokens += row.cacheCreationTokens;
    member.totalCostUsd += row.totalCostUsd;
    member.quotaDelta5hPct += row.quotaDelta5hPct;
    member.quotaDeltaWeeklyPct += row.quotaDeltaWeeklyPct;
    member.lastSeenAt = Math.max(member.lastSeenAt, row.lastSeenAt);
    addPoolCounters(member.poolUsage, row.pool, counters);
    member.poolUsage[row.pool].quotaDeltaWeeklyPct += weeklyDelta;
    member.poolUsage[row.pool].quotaDelta5hPct += fiveHourDelta;
    entry.sessions.add(sessionKey);
    entry.poolSessions[row.pool].add(sessionKey);
    const deviceKey = row.sourceMemberId + "\u0000" + row.deviceId;
    let deviceSessions = entry.deviceSessions.get(deviceKey);
    if (!deviceSessions) {
      deviceSessions = new Set();
      entry.deviceSessions.set(deviceKey, deviceSessions);
    }
    const newDeviceSession = !deviceSessions.has(row.sessionId);
    deviceSessions.add(row.sessionId);
    addDeviceUsage(member, row.sourceMemberId, row.deviceId, row.deviceName, {
      requestCount: row.requestCount,
      totalTokens: tokens,
      totalCostUsd: row.totalCostUsd,
      sessionCount: newDeviceSession ? 1 : 0,
      lastSeenAt: row.lastSeenAt,
    });
  }
  const members: SummaryMember[] = [];
  for (const entry of byMember.values()) {
    entry.member.sessionCount = entry.sessions.size;
    for (const pool of POOL_NAMES) {
      entry.member.poolUsage[pool].sessionCount = entry.poolSessions[pool].size;
    }
    members.push(entry.member);
  }
  for (const pool of POOL_NAMES) {
    familyPools[pool].sessionCount = familySessions[pool].size;
  }
  finalizeMemberAggregation(familyTotal, members);
  finalizePoolShares(familyPools, members);
  return { familyTotal, familyPools, members };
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
  familyPools: PoolUsageMap;
  members: SummaryMember[];
} {
  const familyTotal = emptyFamilyTotals();
  const familyPools = emptyPoolUsageMap();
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
    for (const [pool, counters] of Object.entries(row.poolUsage)) {
      addPoolCounters(familyPools, pool as PoolName, counters);
      addPoolCounters(member.poolUsage, pool as PoolName, counters);
    }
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
  finalizePoolShares(familyPools, members);
  return { familyTotal, familyPools, members };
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
    rolledOverTiers: [],
  };
}

async function loadDeviceStatus(
  env: DbEnv,
  mergeMap: Map<string, MemberMergeRule>,
): Promise<DeviceStatus[]> {
  const rows = await env.DB.prepare(
    `SELECT d.member_id, d.device_id, d.member_name, d.device_name, d.os, d.client_version, d.problem, d.seen_at,
       (SELECT MAX(c.ts) FROM usage_calls c WHERE c.member_id = d.member_id AND c.device_id = d.device_id) AS call_usage_at,
       (SELECT MAX(s.last_seen_at) FROM usage_slices s WHERE s.member_id = d.member_id AND s.device_id = d.device_id) AS slice_usage_at,
       (SELECT MAX(h.bucket_start) + 3599 FROM usage_hourly h WHERE h.member_id = d.member_id AND h.device_id = d.device_id) AS hourly_usage_at
     FROM devices d
     ORDER BY d.member_id, d.device_id`,
  ).all<Record<string, unknown>>();
  const merged = new Map<string, DeviceStatus>();
  for (const row of rows.results || []) {
    const sourceMemberId = String(row.member_id || "");
    const resolved = resolveMemberIdentity(
      sourceMemberId,
      String(row.member_name || sourceMemberId),
      mergeMap,
    );
    const deviceId = String(row.device_id || "default");
    const key = resolved.memberId + "\u0000" + deviceId;
    const lastUsageAt = Math.max(
      numberValue(row.call_usage_at),
      numberValue(row.slice_usage_at),
      numberValue(row.hourly_usage_at),
    );
    const next: DeviceStatus = {
      memberId: resolved.memberId,
      memberName: resolved.memberName,
      deviceId,
      deviceName: String(row.device_name || ""),
      os: String(row.os || ""),
      clientVersion: String(row.client_version || ""),
      problem: String(row.problem || ""),
      seenAt: numberValue(row.seen_at),
      lastUsageAt: lastUsageAt > 0 ? lastUsageAt : null,
    };
    const existing = merged.get(key);
    if (!existing || next.seenAt >= existing.seenAt) merged.set(key, next);
  }
  // A pre-upgrade member's rows keep flowing under device 'default' even though the same
  // physical machine now reports under its uuid: once a named device is at least as fresh as
  // the legacy entry, the legacy entry is the same machine and would double-list the member.
  const devices = Array.from(merged.values());
  const namedSeenAt = new Map<string, number>();
  for (const device of devices) {
    if (device.deviceId === "default") continue;
    const current = namedSeenAt.get(device.memberId) || 0;
    if (device.seenAt > current) namedSeenAt.set(device.memberId, device.seenAt);
  }
  return devices
    .filter(
      (device) =>
        device.deviceId !== "default" ||
        device.seenAt > (namedSeenAt.get(device.memberId) || 0),
    )
    .sort(
      (left, right) =>
        left.memberId.localeCompare(right.memberId) ||
        left.deviceId.localeCompare(right.deviceId),
    );
}

async function loadUnattributedUsage(
  env: DbEnv,
  startTs: number,
  endTs: number | null,
  mergeMap: Map<string, MemberMergeRule>,
): Promise<UnattributedUsage[]> {
  const params: number[] = [startTs];
  let clause = "WHERE c.account_key = '' AND c.ts >= ?";
  if (endTs !== null) {
    clause += " AND c.ts < ?";
    params.push(endTs);
  }
  const rows = await env.DB.prepare(
    `SELECT c.member_id, MAX(c.member_name) AS member_name,
       COUNT(*) AS request_count,
       COALESCE(SUM(c.input_tokens + c.output_tokens + c.cache_read_tokens + c.cache_creation_tokens), 0) AS total_tokens,
       COALESCE(SUM(c.total_cost_usd * CASE WHEN c.model LIKE '%carbon%' THEN ${CARBON_QUOTA_WEIGHT} ELSE 1 END), 0) AS total_cost_usd,
       MIN(c.ts) AS first_seen_at,
       MAX(c.ts) AS last_seen_at,
       (SELECT account_key FROM account_assignments aa WHERE aa.member_id = c.member_id) AS assigned_to
     FROM usage_calls c
     ${clause}
     GROUP BY c.member_id
     ORDER BY total_cost_usd DESC`,
  )
    .bind(...params)
    .all<Record<string, unknown>>();
  return (rows.results || []).map((row) => {
    const sourceMemberId = String(row.member_id || "");
    const resolved = resolveMemberIdentity(
      sourceMemberId,
      String(row.member_name || sourceMemberId),
      mergeMap,
    );
    const assignedTo = String(row.assigned_to || "");
    return {
      memberId: resolved.memberId,
      sourceMemberId,
      memberName: resolved.memberName,
      requestCount: numberValue(row.request_count),
      totalTokens: numberValue(row.total_tokens),
      totalCostUsd: numberValue(row.total_cost_usd),
      firstSeenAt: numberValue(row.first_seen_at),
      lastSeenAt: numberValue(row.last_seen_at),
      assignedTo: assignedTo || null,
    };
  });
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
  const now = nowSeconds();
  const rawLatestQuota = await loadLatestQuota(
    env,
    effectiveAccountKey,
    mergeMap,
  );
  const rawTiers = rawLatestQuota?.tiers || [];
  const tierWindows = await resolveTierWindows(
    env,
    effectiveAccountKey,
    rawTiers,
    now,
  );
  // Quota as it stands now: a pool whose reset time passed is shown as a fresh 0% window even
  // when nobody reported a new snapshot since the reset.
  const currentTiers = normalizeTiersForNow(rawTiers, tierWindows);
  const latestQuota: LatestQuota | null = rawLatestQuota
    ? {
        ...rawLatestQuota,
        tiers: currentTiers,
        minRemainingPct: currentTiers.length
          ? Math.min(...currentTiers.map((tier) => tier.remainingPct))
          : rawLatestQuota.minRemainingPct,
        rolledOverTiers: rawTiers
          .filter((tier) => tierWindows.get(tier.name)?.rolledOver)
          .map((tier) => tier.name),
      }
    : null;
  const poolWindows = poolWindowsFor(rawTiers, tierWindows);
  const quotaSettings = await loadQuotaSettings(env);
  const weeklyEntries = rawTiers
    .filter((tier) => tier.name.endsWith("_weekly"))
    .map((rawTier) => {
      const window = tierWindows.get(rawTier.name);
      const current =
        currentTiers.find((tier) => tier.name === rawTier.name) || rawTier;
      const tierWindowStart = window?.windowStart ?? now - 7 * 86400;
      return {
        rawTier,
        current,
        windowStart: tierWindowStart,
        windowEnd: window?.windowEnd ?? null,
        rolledOver: window?.rolledOver ?? false,
      };
    });
  // Every point where a row may need to be split for exact window filtering: pool cycle
  // starts and the weekly tier window edges. The calls aggregation groups per segment of
  // these boundaries, so a group never straddles one.
  const windowBoundaries = new Set<number>();
  for (const entry of poolWindows) {
    if (entry.windowStart !== null) windowBoundaries.add(entry.windowStart);
  }
  for (const entry of weeklyEntries) {
    windowBoundaries.add(entry.windowStart);
    if (entry.windowEnd !== null) windowBoundaries.add(entry.windowEnd);
  }
  const boundaries = Array.from(windowBoundaries);
  const untracked: UntrackedPoolSummary[] = [];
  const capacityEstimate: { gemini: number | null; third_party: number | null } = {
    gemini: null,
    third_party: null,
  };
  const poolCycleStart = (pool: PoolName): number | null =>
    poolWindows.find(
      (entry) =>
        entry.pool === (pool === "third_party" ? "third_party" : "gemini"),
    )?.windowStart ?? null;
  let minDateUtc = rangeStart(range);
  let minLastSeenAt: number | null = null;
  let windowStart: number | null = null;
  let windowEnd: number | null = null;
  let useHourlyRange = false;
  if (range === "current_week") {
    const known = poolWindows.filter((entry) => entry.windowStart !== null);
    if (known.length > 0) {
      const primary =
        known.find((entry) => entry.pool === "gemini") || known[0];
      windowStart = primary.windowStart;
      windowEnd = primary.windowEnd ?? now;
      minLastSeenAt = Math.min(
        ...known.map((entry) => entry.windowStart as number),
      );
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

  let sliceRows = await loadSliceRows(
    env,
    effectiveAccountKey,
    minDateUtc,
    minLastSeenAt,
    mergeMap,
    boundaries,
  );
  if (range === "current_week" && minLastSeenAt !== null) {
    // Each pool only counts inside its own cycle: Gemini usage from before the Gemini reset is
    // excluded even while the Claude/GPT cycle (which started earlier) is still running.
    sliceRows = sliceRows.filter((row) => {
      const start = poolCycleStart(row.pool) ?? windowStart;
      return start === null || row.lastSeenAt >= start;
    });
  }
  const sliceAggregate = aggregateMembersFromSlices(sliceRows);
  let familyTotal = sliceAggregate.familyTotal;
  let familyPools = sliceAggregate.familyPools;
  let members = sliceAggregate.members;

  let tlMinBucket: number;
  let tlMaxTs: number;
  if (useHourlyRange && windowStart !== null && windowEnd !== null) {
    tlMinBucket = Math.floor(windowStart / 3600) * 3600;
    tlMaxTs = windowEnd > windowStart ? windowEnd : tlMinBucket + 3600;
  } else if (range === "current_week" && minLastSeenAt !== null) {
    tlMinBucket = Math.floor(minLastSeenAt / 3600) * 3600;
    tlMaxTs = now + 3600;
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
    minDateUtc,
    minLastSeenAt,
    mergeMap,
    boundaries,
  );
  if (useHourlyRange) {
    const aggregated = aggregateMembersFromActivity(activityRows);
    familyTotal = aggregated.familyTotal;
    familyPools = aggregated.familyPools;
    members = aggregated.members;
  }

  const ultraOverview: UltraOverview = {
    activeMemberCount: members.length,
    reportedAccountCount: accounts.length,
    latestReportedBy: latestQuota?.reportedBy || null,
    latestReportedAt: latestQuota?.capturedAt || null,
    latestReportedAccount: latestQuota?.accountKey || null,
    cycleTiers: [],
  };
  if (weeklyEntries.length > 0) {
    const minimumWindowStart = Math.min(
      ...weeklyEntries.map((entry) => entry.windowStart),
    );
    const shareSourceRows = await loadSliceRows(
      env,
      effectiveAccountKey,
      null,
      minimumWindowStart,
      mergeMap,
      boundaries,
    );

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
    const earliestSnapshot = parseSnapshotRow(
      await (
        earliestParams.length
          ? earliestStatement.bind(...earliestParams)
          : earliestStatement
      ).first<Record<string, unknown>>(),
    );
    // Usage already on the meter when tracking began is not split among members.
    const baselineFor = (rawTier: QuotaTierInput, tierWindowStart: number) => {
      const trackingBeforeWindow =
        earliestSnapshot !== null && earliestSnapshot.capturedAt < tierWindowStart;
      if (trackingBeforeWindow) return 0;
      const match = earliestSnapshot?.tiers.find(
        (candidate) =>
          candidate.name === rawTier.name &&
          (!candidate.resetsAt ||
            !rawTier.resetsAt ||
            candidate.resetsAt === rawTier.resetsAt),
      );
      return match?.utilization ?? 0;
    };

    const allShareRows =
      effectiveAccountKey === "all"
        ? shareSourceRows
        : await loadSliceRows(
            env,
            "all",
            null,
            minimumWindowStart,
            mergeMap,
            boundaries,
          );
    const tierShares = weeklyEntries.map((entry) => ({
      ...entry,
      baselineUsedPct: entry.rolledOver
        ? 0
        : baselineFor(entry.rawTier, entry.windowStart),
      shareRows: shareRowsForTierWindow(
        shareSourceRows,
        entry.rawTier.name,
        entry.windowStart,
        entry.windowEnd,
      ),
      allShareRows: shareRowsForTierWindow(
        allShareRows,
        entry.rawTier.name,
        entry.windowStart,
        entry.windowEnd,
      ),
    }));
    for (const entry of tierShares) {
      const pool = tierBucket(entry.current.name);
      const units = quotaSettings.plan ? PLAN_UNITS[quotaSettings.plan] : 0;
      const base = quotaSettings.proBaseUsd[pool];
      const trackedUsd = entry.allShareRows.reduce(
        (sum, row) => sum + row.totalCostUsd,
        0,
      );
      const capacityUsd =
        units > 0 && base !== null && entry.windowStart !== null
          ? base * units
          : null;
      const usedUsd =
        capacityUsd !== null ? (capacityUsd * entry.current.utilization) / 100 : null;
      untracked.push({
        pool,
        tierName: entry.current.name,
        capacityUsd,
        usedUsd,
        trackedUsd,
        untrackedUsd:
          usedUsd === null ? null : Math.max(0, usedUsd - trackedUsd),
        untrackedPct:
          usedUsd === null || capacityUsd === null || capacityUsd <= 0
            ? null
            : (Math.max(0, usedUsd - trackedUsd) / capacityUsd) * 100,
      });
      if (
        capacityEstimate[pool] === null &&
        units > 0 &&
        entry.current.utilization >= 5 &&
        trackedUsd > 0
      ) {
        capacityEstimate[pool] = trackedUsd / (entry.current.utilization / 100) / units;
      }
    }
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
      current,
      windowStart: tierWindowStart,
      baselineUsedPct,
      shareRows,
    } of tierShares) {
      const totalCost = shareRows.reduce((sum, row) => sum + row.totalCostUsd, 0);
      const totalTokens = shareRows.reduce(
        (sum, row) => sum + totalTokensOf(row),
        0,
      );
      const trackedUsedPct = clampPct(
        Math.max(0, current.utilization - baselineUsedPct),
      );
      for (const member of members) {
        const mine = shareRows.filter((row) => row.memberId === member.memberId);
        const memberCost = mine.reduce((sum, row) => sum + row.totalCostUsd, 0);
        const memberTokens = mine.reduce(
          (sum, row) => sum + totalTokensOf(row),
          0,
        );
        const share =
          totalCost > 0
            ? memberCost / totalCost
            : totalTokens > 0
              ? memberTokens / totalTokens
              : 0;
        member.weeklyQuotaTiers.push({
          tierName: current.name,
          accountUsedPct: current.utilization,
          baselineUsedPct,
          trackedUsedPct,
          memberUsedPct: clampPct(trackedUsedPct * share),
          memberSharePct: share * 100,
          resetsAt: current.resetsAt,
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
    ultraOverview.cycleTiers = tierShares.map((entry) => ({
      tierName: entry.current.name,
      accountUsedPct: entry.current.utilization,
      remainingPct: entry.current.remainingPct,
      baselineUsedPct: entry.baselineUsedPct,
      trackedUsedPct: clampPct(
        Math.max(0, entry.current.utilization - entry.baselineUsedPct),
      ),
      resetsAt: entry.current.resetsAt,
      windowStart: entry.windowStart,
      windowEnd: entry.windowEnd,
      rolledOver: entry.rolledOver,
    }));
  }
  ultraOverview.activeMemberCount = members.filter(
    (member) => member.requestCount > 0,
  ).length;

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

  const scopeAll = scope === "all" || !normalizedMemberId;
  const sessionMinLastSeenAt =
    useHourlyRange && windowStart !== null ? windowStart : minLastSeenAt;
  const sessionMinDateUtc = useHourlyRange ? null : minDateUtc;
  let sessionRows = await loadSliceRows(
    env,
    effectiveAccountKey,
    sessionMinDateUtc,
    sessionMinLastSeenAt,
    mergeMap,
    boundaries,
  );
  if (useHourlyRange && windowEnd !== null) {
    // Sessions that only start after the window do not belong to it; the SQL side has no
    // upper-bound filter, so this is applied here (the lower bound is inside the query).
    const sessionWindowEnd = windowEnd;
    sessionRows = sessionRows.filter(
      (row) => row.firstSeenAt <= sessionWindowEnd,
    );
  }

  // One row per (session, pool): a session that used both Gemini and Claude/GPT shows twice.
  const sessionsByKey = new Map<string, SummarySession>();
  for (const row of sessionRows) {
    const inputTokens = row.inputTokens;
    const outputTokens = row.outputTokens;
    const cacheReadTokens = row.cacheReadTokens;
    const cacheCreationTokens = row.cacheCreationTokens;
    const sourceMemberId = row.sourceMemberId;
    const resolved = {
      memberId: row.memberId,
      memberName: row.memberName,
    };
    const model = row.model || "unknown";
    const pool = row.pool;
    const lastSeenAt = row.lastSeenAt;
    if (range === "current_week" && minLastSeenAt !== null) {
      const start = poolCycleStart(pool) ?? windowStart;
      if (start !== null && lastSeenAt < start) continue;
    }
    const sessionId = row.sessionId;
    const deviceId = row.deviceId || "default";
    const key = [sourceMemberId, deviceId, sessionId, pool].join("\u0000");
    const quotaDeltas = row.quotaDeltas;
    const existing = sessionsByKey.get(key);
    if (existing) {
      existing.requestCount += row.requestCount;
      existing.totalTokens +=
        inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens;
      existing.totalCostUsd += row.totalCostUsd;
      existing.quotaDelta5hPct += row.quotaDelta5hPct;
      existing.quotaDeltaWeeklyPct += row.quotaDeltaWeeklyPct;
      for (const [tier, value] of Object.entries(quotaDeltas)) {
        existing.quotaDeltas[tier] = (existing.quotaDeltas[tier] || 0) + value;
      }
      if (lastSeenAt > existing.lastSeenAt) {
        existing.lastSeenAt = lastSeenAt;
        existing.model = model;
      }
      continue;
    }
    sessionsByKey.set(key, {
      sessionId,
      memberId: resolved.memberId,
      memberName: resolved.memberName,
      sourceMemberId,
      deviceId,
      deviceName: row.deviceName,
      model,
      pool,
      requestCount: row.requestCount,
      totalTokens:
        inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens,
      totalCostUsd: row.totalCostUsd,
      quotaDelta5hPct: row.quotaDelta5hPct,
      quotaDeltaWeeklyPct: row.quotaDeltaWeeklyPct,
      quotaDeltas,
      lastSeenAt,
    });
  }
  const sessions: SummarySession[] = Array.from(sessionsByKey.values())
    .sort((left, right) => right.lastSeenAt - left.lastSeenAt)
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

  const activityStartTs = useHourlyRange
    ? (windowStart ?? 0)
    : minLastSeenAt !== null
      ? minLastSeenAt
      : minDateUtc
        ? Math.floor(Date.parse(minDateUtc + "T00:00:00Z") / 1000)
        : 0;
  const activityEndTs = useHourlyRange ? windowEnd : null;
  const [devices, unattributed] = await Promise.all([
    loadDeviceStatus(env, mergeMap),
    loadUnattributedUsage(env, activityStartTs, activityEndTs, mergeMap),
  ]);

  return {
    familyName: familyName(env),
    windowStart,
    windowEnd,
    accountKey: effectiveAccountKey,
    accounts,
    range,
    generatedAt: nowSeconds(),
    familyTotal,
    familyTotalByPool: familyPools,
    poolWindows,
    members,
    myUsage,
    sessions,
    latestQuota,
    timeline,
    rangeQuotaDelta,
    ultraOverview,
    merges: mergeRules,
    rawMembers,
    devices,
    unattributed,
    untracked,
    quotaSettings,
    capacityEstimate,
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

async function handleAssignments(request: Request, env: DbEnv): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "POST") {
    let payload: Record<string, unknown>;
    try {
      payload = (await request.json()) as Record<string, unknown>;
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    const memberId = normalizeKey(payload.memberId);
    const accountKey = normalizeKey(payload.accountKey);
    if (!memberId || !accountKey) {
      return json({ error: "memberId_and_accountKey_required" }, 400);
    }
    await env.DB.prepare(
      `INSERT INTO account_assignments (member_id, account_key, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(member_id) DO UPDATE SET
         account_key = excluded.account_key,
         updated_at = excluded.updated_at`,
    )
      .bind(memberId, accountKey, nowSeconds())
      .run();
    return json({ ok: true });
  }
  if (request.method === "DELETE") {
    const memberId = normalizeKey(url.searchParams.get("memberId") || "");
    if (!memberId) return json({ error: "memberId_required" }, 400);
    await env.DB.prepare("DELETE FROM account_assignments WHERE member_id = ?")
      .bind(memberId)
      .run();
    return json({ ok: true });
  }
  return json({ error: "method_not_allowed" }, 405);
}

async function handleSettings(request: Request, env: DbEnv): Promise<Response> {
  if (request.method === "GET") {
    return json(await loadQuotaSettings(env));
  }
  if (request.method === "PUT") {
    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    const raw =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
    const plan = cleanText(raw.plan, "", 20);
    if (plan !== "" && plan !== "pro" && plan !== "ultra5" && plan !== "ultra20") {
      return json({ error: "invalid_plan" }, 400);
    }
    const baseRaw =
      raw.proBaseUsd && typeof raw.proBaseUsd === "object" && !Array.isArray(raw.proBaseUsd)
        ? (raw.proBaseUsd as Record<string, unknown>)
        : {};
    for (const key of ["gemini", "third_party"]) {
      const entry = baseRaw[key];
      if (entry === undefined || entry === null) continue;
      const number = Number(entry);
      if (!Number.isFinite(number) || number < 0) {
        return json({ error: "invalid_pro_base_usd" }, 400);
      }
    }
    return json(await saveQuotaSettings(env, payload));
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
  if (url.pathname === "/api/calls" && request.method === "POST") {
    return handleCalls(request, env);
  }
  if (url.pathname === "/api/assignments") {
    return handleAssignments(request, env);
  }
  if (url.pathname === "/api/settings") {
    return handleSettings(request, env);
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
    .pool-badge { display: inline-block; border-radius: 999px; padding: 2px 8px; font-size: 11px; font-weight: 650; }
    .pool-gemini { background: rgba(37, 99, 235, 0.13); color: #2563eb; }
    .pool-third_party { background: rgba(217, 119, 6, 0.15); color: #c2410c; }
    .pool-unknown { background: var(--accent-soft); color: var(--muted); }
    .strip-title { font-size: 13px; font-weight: 700; margin: 0 0 6px; }
    .member-dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 6px; vertical-align: 1px; }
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
            <th>成员</th><th class="numeric">Gemini 费用</th><th class="numeric">Claude / GPT 费用</th><th>总费用占比</th><th class="numeric">Token</th><th class="numeric">会话数</th><th class="numeric">Gemini 周额度已用</th><th class="numeric">Claude / GPT 周额度已用</th><th>最近活跃</th>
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
      <h2>套餐与未统计额度</h2>
      <div class="panel" style="padding:16px">
        <div style="display:grid;grid-template-columns:repeat(4,minmax(130px,1fr)) auto;gap:8px;align-items:end">
          <label class="subtle">套餐
            <select id="planSelect">
              <option value="">未设置</option>
              <option value="pro">Pro</option>
              <option value="ultra5">Ultra 5×</option>
              <option value="ultra20">Ultra 20×</option>
            </select>
          </label>
          <label class="subtle">Gemini Pro 基数（美元）
            <input id="geminiBase" type="number" min="0" step="0.01">
          </label>
          <label class="subtle">Claude / GPT Pro 基数（美元）
            <input id="thirdBase" type="number" min="0" step="0.01">
          </label>
          <div id="capacityEstimate" class="subtle"></div>
          <button id="saveSettings" class="primary">保存设置</button>
        </div>
        <div id="untrackedCards" class="summary-grid" style="margin-top:14px"></div>
      </div>
    </section>

    <section>
      <h2>设备状态</h2>
      <div class="panel table-wrap">
        <table>
          <thead><tr><th>成员</th><th>设备</th><th>版本</th><th>最近上报</th><th>最近用量</th><th>问题</th></tr></thead>
          <tbody id="deviceRows"></tbody>
        </table>
        <div id="deviceEmpty" class="empty" hidden>还没有设备上报</div>
      </div>
    </section>

    <section>
      <h2>未识别账号</h2>
      <div class="panel" style="padding:16px">
        <div class="subtle" style="margin-bottom:12px">客户端无法按时间归属到 Google 账号的调用不会计入家庭总计。可在这里把它们指派给某个账号；指派可随时撤销。</div>
        <div id="unattributedList"></div>
        <div id="unattributedEmpty" class="empty" hidden>没有未识别账号的调用</div>
      </div>
    </section>

    <section>
      <h2>最近会话</h2>
      <div class="panel table-wrap">
        <table>
          <thead><tr>
            <th>会话</th><th>成员</th><th>额度池</th><th>模型</th><th class="numeric">Token</th><th class="numeric">费用</th><th class="numeric">5h %</th><th class="numeric">周 %</th><th>最后活跃</th>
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
      var rolledOver = latestQuota.rolledOverTiers || [];
      latestQuota.tiers.forEach(function(tier) {
        var remaining = Number(tier.remainingPct) || 0;
        var resetText = rolledOver.indexOf(tier.name) >= 0 ? "已过重置时间，已清零" : resetCountdown(tier.resetsAt);
        var node = card(tierName(tier.name), fmtPct(remaining), "已用 " + fmtPct(tier.utilization) + " · " + resetText);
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
      var gemini = tiers.filter(function(tier) { return !isThirdPartyTierName(tier.tierName); })[0];
      var third = tiers.filter(function(tier) { return isThirdPartyTierName(tier.tierName); })[0];
      var pools = data.familyTotalByPool || {};
      var geminiUsage = pools.gemini || {};
      var thirdUsage = pools.third_party || {};
      var unknownUsage = pools.unknown || {};
      var activeText = fmtInt(overview.activeMemberCount || 0) + " 位活跃成员";
      var unknownText = (Number(unknownUsage.totalCostUsd) || 0) > 0 ? " · 另有未识别模型 " + fmtCost(unknownUsage.totalCostUsd) : "";
      container.appendChild(card("Gemini 周期费用", fmtCost(geminiUsage.totalCostUsd), fmtInt(geminiUsage.requestCount) + " 次请求 · " + fmtInt(geminiUsage.sessionCount) + " 个会话 · " + poolWindowText(data, "gemini")));
      container.appendChild(card("Claude / GPT 周期费用", fmtCost(thirdUsage.totalCostUsd), fmtInt(thirdUsage.requestCount) + " 次请求 · " + fmtInt(thirdUsage.sessionCount) + " 个会话 · " + poolWindowText(data, "third_party")));
      container.appendChild(quotaOverviewCard("Gemini 每周 Ultra 总览", gemini, activeText + unknownText));
      container.appendChild(quotaOverviewCard("Claude / GPT 每周 Ultra 总览", third, "合计 " + fmtCost(total.totalCostUsd) + " · " + fmtInt(total.totalTokens) + " Token" + (mine ? " · 我的费用 " + fmtCost(mine.totalCostUsd) : "")));
    }
    var settingsInputsDirty = false;
    function renderUntracked(data) {
      var container = byId("untrackedCards");
      clearNode(container);
      var settings = data.quotaSettings || { plan: "", proBaseUsd: {} };
      var rows = data.untracked || [];
      ["gemini", "third_party"].forEach(function(pool) {
        var row = rows.filter(function(entry) { return entry.pool === pool; })[0];
        var label = poolLabel(pool) + " 未统计";
        if (!settings.plan) {
          container.appendChild(card(label, "未设置套餐", "选择套餐后计算家庭组已用但未跟踪的额度"));
          return;
        }
        if (!row || row.untrackedUsd === null || row.untrackedUsd === undefined) {
          container.appendChild(card(label, "—", "缺少套餐基数或周期起点，暂不能计算"));
          return;
        }
        container.appendChild(card(label, fmtCost(row.untrackedUsd), fmtPct(row.untrackedPct) + " · 已统计 " + fmtCost(row.trackedUsd) + " / 表观已用 " + fmtCost(row.usedUsd)));
      });
      if (!settingsInputsDirty) {
        byId("planSelect").value = settings.plan || "";
        var base = settings.proBaseUsd || {};
        byId("geminiBase").value = base.gemini === null || base.gemini === undefined ? "" : String(base.gemini);
        byId("thirdBase").value = base.third_party === null || base.third_party === undefined ? "" : String(base.third_party);
      }
      var estimate = data.capacityEstimate || {};
      var parts = [];
      if (estimate.gemini) parts.push("Gemini 估算基数 " + fmtCost(estimate.gemini));
      if (estimate.third_party) parts.push("Claude / GPT 估算基数 " + fmtCost(estimate.third_party));
      byId("capacityEstimate").textContent = parts.join(" · ") || "用量达到 5% 后显示基数估算";
    }
    async function saveQuotaSettings() {
      var gemini = byId("geminiBase").value.trim();
      var third = byId("thirdBase").value.trim();
      try {
        await api("/api/settings", {
          method: "PUT",
          body: {
            plan: byId("planSelect").value,
            proBaseUsd: {
              gemini: gemini ? Number(gemini) : null,
              third_party: third ? Number(third) : null
            }
          }
        });
        settingsInputsDirty = false;
        refresh({ silent: true });
      } catch (error) {
        setStatus(error && error.message ? error.message : String(error), true);
      }
    }
    function relativeTime(seconds) {
      if (!seconds) return "—";
      var diff = Math.max(0, Math.floor(Date.now() / 1000) - seconds);
      if (diff < 60) return diff + " 秒前";
      if (diff < 3600) return Math.floor(diff / 60) + " 分钟前";
      if (diff < 86400) return Math.floor(diff / 3600) + " 小时前";
      return Math.floor(diff / 86400) + " 天前";
    }
    function renderDevices(devices) {
      var body = byId("deviceRows");
      clearNode(body);
      byId("deviceEmpty").hidden = devices.length > 0;
      devices.forEach(function(device) {
        var tr = document.createElement("tr");
        var offline = device.seenAt && Math.floor(Date.now() / 1000) - device.seenAt > 900;
        var memberCell = el("td", "member-name", device.memberName || device.memberId);
        if (offline) {
          var marker = el("span", "pool-badge pool-third_party", "离线");
          marker.style.marginLeft = "6px";
          memberCell.appendChild(marker);
        }
        tr.appendChild(memberCell);
        tr.appendChild(el("td", "", (device.deviceName || device.deviceId || "default") + (device.os ? " · " + device.os : "")));
        tr.appendChild(el("td", "", device.clientVersion || "旧版"));
        tr.appendChild(el("td", "", relativeTime(device.seenAt)));
        tr.appendChild(el("td", "", device.lastUsageAt ? fmtTime(device.lastUsageAt) : "—"));
        var problem = el("td", "", device.problem || "—");
        if (device.problem) problem.style.color = "var(--red)";
        tr.appendChild(problem);
        body.appendChild(tr);
      });
    }
    function renderUnattributed(data) {
      var list = byId("unattributedList");
      clearNode(list);
      var rows = data.unattributed || [];
      byId("unattributedEmpty").hidden = rows.length > 0;
      rows.forEach(function(row) {
        var line = el("div", "member-pill", (row.memberName || row.memberId) + " · " + fmtInt(row.requestCount) + " 次 · " + fmtCost(row.totalCostUsd) + (row.assignedTo ? " · 已指派到 " + row.assignedTo : ""));
        line.style.marginRight = "7px";
        line.style.marginTop = "7px";
        if (!row.assignedTo) {
          var select = document.createElement("select");
          select.style.width = "auto";
          select.style.marginLeft = "7px";
          var empty = document.createElement("option");
          empty.value = "";
          empty.textContent = "选择账号";
          select.appendChild(empty);
          (data.accounts || []).forEach(function(account) {
            if (!account) return;
            var option = document.createElement("option");
            option.value = account;
            option.textContent = account;
            select.appendChild(option);
          });
          var button = document.createElement("button");
          button.textContent = "指派";
          button.style.padding = "3px 7px";
          button.style.marginLeft = "5px";
          button.addEventListener("click", function() {
            if (!select.value) return;
            api("/api/assignments", { method: "POST", body: { memberId: row.sourceMemberId || row.memberId, accountKey: select.value } }).then(function() {
              refresh({ silent: true });
            }).catch(function(error) {
              setStatus(error && error.message ? error.message : String(error), true);
            });
          });
          line.appendChild(select);
          line.appendChild(button);
        } else {
          var undo = document.createElement("button");
          undo.textContent = "撤销指派";
          undo.style.padding = "3px 7px";
          undo.style.marginLeft = "7px";
          undo.addEventListener("click", function() {
            api("/api/assignments?memberId=" + encodeURIComponent(row.sourceMemberId || row.memberId), { method: "DELETE" }).then(function() {
              refresh({ silent: true });
            }).catch(function(error) {
              setStatus(error && error.message ? error.message : String(error), true);
            });
          });
          line.appendChild(undo);
        }
        list.appendChild(line);
      });
    }
    function isThirdPartyTierName(name) { return /third_party|claude|gpt/.test(String(name || "")); }
    function poolLabel(pool) {
      if (pool === "gemini") return "Gemini";
      if (pool === "third_party") return "Claude / GPT";
      return "未识别";
    }
    function poolWindowText(data, pool) {
      if (data.range !== "current_week") return "所选时段";
      var window = (data.poolWindows || []).filter(function(entry) { return entry.pool === pool; })[0];
      if (!window || !window.windowStart) return "周期未知";
      if (window.rolledOver) return "已于 " + fmtTime(window.windowStart) + " 重置，新周期未开始计时";
      return fmtTime(window.windowStart) + " 起";
    }
    function quotaOverviewCard(label, tier, extra) {
      if (!tier) return card(label, "—", "等待配额上报" + (extra ? " · " + extra : ""));
      var value = "已用 " + fmtPct(tier.accountUsedPct) + " / 剩 " + fmtPct(tier.remainingPct);
      var note = tier.rolledOver
        ? "已重置清零，等待新周期首次使用 · " + extra
        : "接入前基线 " + fmtPct(tier.baselineUsedPct) + " · 本周期净增 " + fmtPct(tier.trackedUsedPct) + " · " + resetCountdown(tier.resetsAt) + " · " + extra;
      return card(label, value, note);
    }
    function tdNumeric(text) {
      var td = el("td", "numeric", text);
      return td;
    }
    // One distinct color per member for the whole page: every member ID seen in the response is
    // sorted and takes the next palette slot; past the palette, golden-angle hues keep them apart.
    var memberPalette = ["#4f6bed", "#16a34a", "#ea580c", "#db2777", "#0891b2", "#9333ea", "#ca8a04", "#dc2626", "#0d9488", "#7c3aed", "#65a30d", "#c026d3"];
    var memberColors = {};
    function assignMemberColors(data) {
      var ids = {};
      (data.members || []).forEach(function(member) { ids[member.memberId] = true; });
      (data.timeline || []).forEach(function(bucket) {
        (bucket.members || []).forEach(function(member) { ids[member.memberId] = true; });
      });
      (data.sessions || []).forEach(function(session) { ids[session.memberId] = true; });
      memberColors = {};
      Object.keys(ids).filter(Boolean).sort().forEach(function(id, index) {
        memberColors[id] = index < memberPalette.length
          ? memberPalette[index]
          : "hsl(" + Math.round((index * 137.508) % 360) + ", 62%, 48%)";
      });
    }
    function memberColor(memberId) {
      return memberColors[String(memberId || "")] || "var(--muted)";
    }
    function memberDot(memberId) {
      var dot = el("span", "member-dot");
      dot.style.background = memberColor(memberId);
      return dot;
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
      memberIds.sort().forEach(function(id) {
        var pill = el("span", "legend-pill", "● " + id);
        pill.style.color = memberColor(id);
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
          segment.style.background = memberColor(member.memberId);
          segment.style.width = totalCost > 0 ? Math.max(2, ((Number(member.totalCostUsd) || 0) / totalCost) * 100) + "%" : "2px";
          bar.appendChild(segment);
        });
        middle.appendChild(bar);
        var pills = el("div", "timeline-members");
        (bucket.members || []).forEach(function(member) {
          var share = totalCost > 0 ? ((Number(member.totalCostUsd) || 0) / totalCost) * 100 : 0;
          var pill = el("span", "member-pill", "● " + (member.memberName || member.memberId) + " " + fmtCost(member.totalCostUsd) + " (" + share.toFixed(0) + "%) · " + fmtInt(member.requestCount) + "次");
          pill.style.color = memberColor(member.memberId);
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
        var memberNameCell = el("td", "member-name");
        memberNameCell.appendChild(memberDot(member.memberId));
        memberNameCell.appendChild(document.createTextNode(member.memberName || member.memberId));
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
        var pools = member.poolUsage || {};
        tr.appendChild(poolCostCell(pools.gemini));
        tr.appendChild(poolCostCell(pools.third_party, pools.unknown));
        var share = document.createElement("td");
        share.appendChild(el("div", "", fmtPct(member.costSharePct)));
        share.appendChild(smallMeter(member.costSharePct));
        tr.appendChild(share);
        tr.appendChild(tdNumeric(fmtInt(member.totalTokens)));
        tr.appendChild(tdNumeric(fmtInt(member.sessionCount)));
        tr.appendChild(poolQuotaCell(memberPoolTier(member, "gemini"), pools.gemini));
        tr.appendChild(poolQuotaCell(memberPoolTier(member, "third_party"), pools.third_party));
        tr.appendChild(el("td", "", fmtTime(member.lastSeenAt)));
        body.appendChild(tr);
      });
    }
    function poolCostCell(usage, unknownUsage) {
      usage = usage || {};
      var td = el("td", "numeric");
      td.appendChild(el("div", "", fmtCost(usage.totalCostUsd)));
      var parts = [fmtInt(usage.requestCount) + " 次", "占该池 " + fmtPct(usage.costSharePct)];
      var sub = el("div", "subtle", parts.join(" · "));
      sub.style.fontSize = "11px";
      td.appendChild(sub);
      if (unknownUsage && (Number(unknownUsage.totalCostUsd) || 0) > 0) {
        var unknownSub = el("div", "subtle", "未识别模型 " + fmtCost(unknownUsage.totalCostUsd));
        unknownSub.style.fontSize = "11px";
        td.appendChild(unknownSub);
      }
      return td;
    }
    function memberPoolTier(member, pool) {
      var tiers = (member.weeklyQuotaTiers || []).filter(function(tier) {
        return (pool === "third_party") === isThirdPartyTierName(tier.tierName);
      });
      return tiers.filter(function(tier) { return tier.tierName === "agy_gemini_weekly"; })[0] || tiers[0] || null;
    }
    function poolQuotaCell(tier, usage) {
      var td = el("td", "numeric");
      if (!tier) {
        td.appendChild(el("div", "", "—"));
        return td;
      }
      td.appendChild(el("div", "", fmtPct(tier.memberUsedPct)));
      if ((Number(tier.memberUsedPct) || 0) >= 20) {
        var cap = el("span", "", "≥20%");
        cap.style.color = "var(--red)";
        cap.style.fontWeight = "700";
        td.appendChild(cap);
      }
      var weeklyDelta = usage ? Number(usage.quotaDeltaWeeklyPct) || 0 : 0;
      var sub = el("div", "subtle", "分摊 " + fmtPct(tier.memberSharePct) + " · 会话实测 " + fmtPct(weeklyDelta));
      sub.style.fontSize = "11px";
      td.appendChild(sub);
      return td;
    }
    function poolBadge(pool) {
      return el("span", "pool-badge pool-" + (pool || "unknown"), poolLabel(pool || "unknown"));
    }
    function sessionPoolDelta(session, suffix) {
      var deltas = session.quotaDeltas || {};
      var total = 0;
      Object.keys(deltas).forEach(function(name) {
        if (name.slice(-suffix.length) !== suffix) return;
        if (session.pool !== "unknown" && (session.pool === "third_party") !== isThirdPartyTierName(name)) return;
        total += Number(deltas[name]) || 0;
      });
      return total;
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
        var sessionMemberCell = el("td", "");
        sessionMemberCell.appendChild(memberDot(session.memberId));
        sessionMemberCell.appendChild(document.createTextNode(session.memberName || session.memberId));
        var sessionDeviceLabel = session.deviceName || (session.deviceId && session.deviceId !== "default" ? session.deviceId : "") || (session.sourceMemberId && session.sourceMemberId !== session.memberId ? session.sourceMemberId : "");
        if (sessionDeviceLabel) {
          var sessionDeviceSub = el("div", "subtle", sessionDeviceLabel);
          sessionDeviceSub.style.fontSize = "11px";
          sessionMemberCell.appendChild(sessionDeviceSub);
        }
        tr.appendChild(sessionMemberCell);
        var poolCell = el("td", "");
        poolCell.appendChild(poolBadge(session.pool));
        tr.appendChild(poolCell);
        tr.appendChild(el("td", "", session.model || "unknown"));
        tr.appendChild(tdNumeric(fmtInt(session.totalTokens)));
        tr.appendChild(tdNumeric(fmtCost(session.totalCostUsd)));
        tr.appendChild(tdNumeric(fmtPct(sessionPoolDelta(session, "_five_hour"))));
        tr.appendChild(tdNumeric(fmtPct(sessionPoolDelta(session, "_weekly"))));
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

    function renderPoolStrip(container, members, pool, title) {
      var withUsage = members.filter(function(member) {
        var usage = (member.poolUsage || {})[pool] || {};
        var tier = memberPoolTier(member, pool);
        return (Number(usage.totalCostUsd) || 0) > 0 || (tier && Number(tier.memberUsedPct) > 0);
      });
      if (!withUsage.length) return;
      var block = el("div");
      block.style.marginBottom = "12px";
      block.appendChild(el("div", "strip-title", title));
      var total = withUsage.reduce(function(sum, member) { return sum + (Number(((member.poolUsage || {})[pool] || {}).totalCostUsd) || 0); }, 0);
      var bar = el("div", "timeline-bar");
      bar.style.width = "100%";
      withUsage.forEach(function(member) {
        var cost = Number(((member.poolUsage || {})[pool] || {}).totalCostUsd) || 0;
        var seg = document.createElement("span");
        seg.className = "timeline-segment";
        seg.style.background = memberColor(member.memberId);
        seg.style.width = total > 0 ? Math.max(2, cost / total * 100) + "%" : "2px";
        seg.title = (member.memberName || member.memberId) + " " + fmtCost(cost);
        bar.appendChild(seg);
      });
      block.appendChild(bar);
      var pills = el("div", "timeline-members");
      pills.style.marginTop = "7px";
      withUsage.forEach(function(member) {
        var usage = (member.poolUsage || {})[pool] || {};
        var tier = memberPoolTier(member, pool);
        var used = tier ? Number(tier.memberUsedPct) || 0 : 0;
        var pill = el("span", "member-pill", "● " + (member.memberName || member.memberId) + " · " + fmtCost(usage.totalCostUsd) + "（" + fmtPct(usage.costSharePct) + "）· 本周期已用 " + fmtPct(used) + " / 20%");
        pill.style.color = used >= 20 ? "var(--red)" : memberColor(member.memberId);
        pills.appendChild(pill);
      });
      block.appendChild(pills);
      container.appendChild(block);
    }
    function renderSummaryData(data) {
      assignMemberColors(data);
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
      var windowLabel = data.range === "current_week" ? "Gemini 周期：" : "查询时段：";
      var quotaDeltaText = "";
      if (data.rangeQuotaDelta && data.rangeQuotaDelta.length > 0) {
        quotaDeltaText = " · 时段配额变化：" + data.rangeQuotaDelta.map(function(tier) {
          return tier.tierName + " " + fmtPct(tier.startUsedPct) + "→" + fmtPct(tier.endUsedPct) + " (" + (tier.deltaPct >= 0 ? "+" : "") + fmtPct(tier.deltaPct) + ")";
        }).join("，");
      }
      var thirdWindow = (data.poolWindows || []).filter(function(entry) { return entry.pool === "third_party"; })[0];
      var thirdText = data.range === "current_week" && thirdWindow && thirdWindow.windowStart
        ? " · Claude / GPT 周期：" + fmtTime(thirdWindow.windowStart) + " ~ " + (thirdWindow.windowEnd ? fmtTime(thirdWindow.windowEnd) : "新周期未开始计时")
        : "";
      windowNode.textContent = data.windowStart && data.windowEnd ? windowLabel + fmtTime(data.windowStart) + " ~ " + fmtTime(data.windowEnd) + thirdText + (data.range === "current_week" ? baselineNote : "") + quotaDeltaText + " · Carbon 费用按 ${CARBON_QUOTA_WEIGHT} 倍计" : "";
      var meta = byId("ultraMeta");
      var quotaReporter = data.latestQuota ? (data.latestQuota.reportedBy || "—") : "—";
      if (data.latestQuota && data.latestQuota.deviceName) quotaReporter += "（" + data.latestQuota.deviceName + "）";
      meta.textContent = data.latestQuota ? "最新配额上报：" + quotaReporter + " · " + fmtTime(data.latestQuota.capturedAt) + "（按最新上报实时更新，谷歌反刍自动同步）" : "等待最新配额上报";
      var strip = byId("allocationStrip");
      clearNode(strip);
      renderPoolStrip(strip, data.members || [], "gemini", "Gemini 费用分摊");
      renderPoolStrip(strip, data.members || [], "third_party", "Claude / GPT 费用分摊");
      renderSummary(data);
      renderUntracked(data);
      renderTimeline(data.timeline || []);
      renderMembers(data.members || []);
      renderDevices(data.devices || []);
      renderUnattributed(data);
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
      byId("saveSettings").addEventListener("click", saveQuotaSettings);
      ["planSelect", "geminiBase", "thirdBase"].forEach(function(id) {
        var input = byId(id);
        input.addEventListener("input", function() { settingsInputsDirty = true; });
        input.addEventListener("change", function() { settingsInputsDirty = true; });
      });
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
