import { invoke } from "@tauri-apps/api/core";

export interface AgyFamilyConfig {
  enabled: boolean;
  serverUrl: string;
  apiKey: string;
  memberId: string;
  memberName: string;
  trackedAccounts: string[];
  reportIntervalSecs: number;
  sampleQuotaOnSync: boolean;
  alertsEnabled: boolean;
  dailyCostLimitUsd: number | null;
  weeklyCostLimitUsd: number | null;
  dailyTokenLimit: number | null;
  sharePctLimit: number | null;
  weeklyQuotaPctLimit: number | null;
  lowQuotaRemainingPct: number | null;
  alertCooldownMins: number;
}

export interface AgyFamilyStatus {
  config: AgyFamilyConfig;
  lastReportAt: number | null;
  lastReportError: string | null;
  lastQuotaSampleAt: number | null;
  currentLiveAccount: string | null;
  knownLocalAccounts: string[];
  problem: string | null;
  unattributedCount: number;
  unattributedCostUsd: number;
}

export interface FamilyDeviceStatus {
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

export interface FamilyUnattributedUsage {
  memberId: string;
  memberName: string;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  firstSeenAt: number;
  lastSeenAt: number;
  assignedTo: string | null;
}

export interface FamilyUntrackedPool {
  pool: string;
  tierName: string | null;
  capacityUsd: number | null;
  usedUsd: number | null;
  trackedUsd: number;
  untrackedUsd: number | null;
  untrackedPct: number | null;
}

export interface FamilyQuotaSettings {
  plan: "" | "pro" | "ultra5" | "ultra20" | string;
  proBaseUsd: {
    gemini: number | null;
    third_party: number | null;
  };
}

export interface FamilyCapacityEstimate {
  gemini: number | null;
  third_party: number | null;
}

export interface FamilyTotals {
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

export interface TimelineMemberUsage {
  memberId: string;
  memberName: string;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  sessionCount: number;
  models: string[];
}

export interface SummaryTimelineBucket {
  bucketStart: number;
  bucketEnd: number;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  members: TimelineMemberUsage[];
  source: "hourly" | "slices_fallback" | string;
}

export interface RangeQuotaDeltaTier {
  tierName: string;
  startUsedPct: number;
  endUsedPct: number;
  deltaPct: number;
  resetsAt: string | null;
}

export interface MemberWeeklyQuotaTier {
  tierName: string;
  accountUsedPct: number;
  baselineUsedPct?: number;
  trackedUsedPct?: number;
  memberUsedPct: number;
  memberSharePct: number;
  resetsAt: string | null;
  windowStart: number | null;
}

export interface FamilyMember extends FamilyTotals {
  memberId: string;
  memberName: string;
  costSharePct: number;
  tokenSharePct: number;
  sessionCount: number;
  lastSeenAt: number;
  weeklyQuotaTiers: MemberWeeklyQuotaTier[];
  maxWeeklyQuotaUsedPct: number;
}

export interface FamilySession {
  sessionId: string;
  memberId: string;
  memberName: string;
  model: string;
  requestCount: number;
  totalTokens: number;
  totalCostUsd: number;
  quotaDelta5hPct: number;
  quotaDeltaWeeklyPct: number;
  quotaDeltas: Record<string, number>;
  lastSeenAt: number;
}

export interface FamilyQuotaTier {
  name: string;
  utilization: number;
  remainingPct: number;
  resetsAt: string | null;
}

export interface FamilyLatestQuota {
  capturedAt: number;
  reportedBy: string;
  minRemainingPct: number | null;
  tiers: FamilyQuotaTier[];
}

export interface FamilySummary {
  familyName: string;
  accountKey: string;
  accounts: string[];
  range:
    | "current_week"
    | "1h"
    | "5h"
    | "24h"
    | "today"
    | "7d"
    | "30d"
    | "all"
    | "custom"
    | string;
  windowStart: number | null;
  windowEnd: number | null;
  generatedAt: number;
  familyTotal: FamilyTotals;
  members: FamilyMember[];
  myUsage: FamilyMember | null;
  sessions: FamilySession[];
  latestQuota: FamilyLatestQuota | null;
  timeline?: SummaryTimelineBucket[];
  rangeQuotaDelta?: RangeQuotaDeltaTier[];
  devices?: FamilyDeviceStatus[];
  unattributed?: FamilyUnattributedUsage[];
  untracked?: FamilyUntrackedPool[];
  quotaSettings?: FamilyQuotaSettings;
  capacityEstimate?: FamilyCapacityEstimate;
}

export interface AgyFamilyAlert {
  key: string;
  kind:
    | "daily_cost"
    | "weekly_cost"
    | "daily_tokens"
    | "share_pct"
    | "weekly_quota_pct"
    | "low_quota"
    | string;
  title: string;
  message: string;
  severity: "warning" | "critical" | string;
  currentValue: number;
  threshold: number;
  accountKey: string;
  tierName: string | null;
}

export interface AgyFamilyAlertEvent {
  accountKey: string;
  memberName: string;
  triggeredAt: number;
  alerts: AgyFamilyAlert[];
}

export interface AgyFamilySyncReport {
  ok: boolean;
  accountsReported: number;
  slicesReported: number;
  quotaSampled: boolean;
  alerts: AgyFamilyAlert[];
  summaries: FamilySummary[];
  errors: string[];
}

export interface AgyFamilyQuotaResetReport {
  accountsReset: string[];
  accountsSkipped: string[];
  removedDeltas: number;
  sync: AgyFamilySyncReport;
}

export const defaultAgyFamilyConfig: AgyFamilyConfig = {
  enabled: false,
  serverUrl: "",
  apiKey: "",
  memberId: "",
  memberName: "",
  trackedAccounts: [],
  reportIntervalSecs: 300,
  sampleQuotaOnSync: true,
  alertsEnabled: true,
  dailyCostLimitUsd: null,
  weeklyCostLimitUsd: null,
  dailyTokenLimit: null,
  sharePctLimit: null,
  weeklyQuotaPctLimit: 20,
  lowQuotaRemainingPct: 20,
  alertCooldownMins: 30,
};

export const agyFamilyApi = {
  getStatus(): Promise<AgyFamilyStatus> {
    return invoke("get_agy_family_status");
  },

  saveConfig(config: AgyFamilyConfig): Promise<AgyFamilyConfig> {
    return invoke("save_agy_family_config", { config });
  },

  syncNow(forceQuotaSample?: boolean): Promise<AgyFamilySyncReport> {
    return invoke("sync_agy_family_now", { forceQuotaSample });
  },

  resetQuota(): Promise<AgyFamilyQuotaResetReport> {
    return invoke("reset_agy_family_quota");
  },

  fetchSummary(
    accountKey?: string,
    range?: string,
    scope?: string,
    startAt?: number,
    endAt?: number,
  ): Promise<FamilySummary> {
    return invoke("fetch_agy_family_summary", {
      accountKey,
      range,
      scope,
      startAt,
      endAt,
    });
  },

  testConnection(serverUrl: string, apiKey: string): Promise<string> {
    return invoke("test_agy_family_connection", { serverUrl, apiKey });
  },

  takePendingAlerts(): Promise<AgyFamilyAlertEvent[]> {
    return invoke("take_pending_agy_family_alerts");
  },

  emitTestAlert(): Promise<void> {
    return invoke("emit_test_agy_family_alert");
  },
};
