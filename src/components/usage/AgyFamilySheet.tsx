import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Users,
} from "lucide-react";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Notice } from "@/components/ui/notice";
import {
  defaultAgyFamilyConfig,
  type AgyFamilyConfig,
  type AgyFamilyStatus,
  type FamilySummary,
} from "@/lib/api/agyFamily";
import { agyFamilyApi, settingsApi } from "@/lib/api";
import { toast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import {
  agyFamilyMemberColors,
  agyFamilyTierLabel,
  formatCompactNumber,
  isAgyThirdPartyTier,
  formatUnixDateTime,
  formatUsd,
} from "./agyFamilyFormat";
import { settingsCardClass, settingsGroupTitleClass } from "./settingsStyles";

type FamilyRange = "current_week" | "5h" | "24h" | "today" | "7d" | "custom";
type SessionScope = "mine" | "all";

const REPORT_INTERVAL_PRESETS = [
  { seconds: 300, label: "5m" },
  { seconds: 900, label: "15m" },
  { seconds: 1800, label: "30m" },
  { seconds: 3600, label: "1h" },
  { seconds: 7200, label: "2h" },
];

function toLocalDatetimeInput(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseLocalDatetimeInput(value: string): number | null {
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? Math.floor(time / 1000) : null;
}

function defaultCustomInputs() {
  const end = Math.floor(Date.now() / 1000);
  return {
    start: toLocalDatetimeInput(end - 3 * 3600),
    end: toLocalDatetimeInput(end),
  };
}

function hourRangeLabel(start: number, end: number): string {
  const left = new Date(start * 1000);
  const right = new Date(end * 1000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(left.getMonth() + 1)}-${pad(left.getDate())} ${pad(left.getHours())}:00–${pad(right.getHours())}:00`;
}

interface AgyFamilySheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function optionalNumber(raw: string): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function NumberInput({
  value,
  onChange,
  placeholder,
  step = "any",
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder?: string;
  step?: string;
}) {
  return (
    <Input
      type="number"
      min="0"
      step={step}
      value={value ?? ""}
      placeholder={placeholder}
      onChange={(event) => onChange(optionalNumber(event.target.value))}
    />
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-caption font-medium text-fg-2">{label}</span>
      {children}
    </label>
  );
}

function SwitchRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-4">
      <span className="text-body font-medium text-fg-1">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

export function AgyFamilySheet({ open, onOpenChange }: AgyFamilySheetProps) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState<"overview" | "settings">("overview");
  const [status, setStatus] = useState<AgyFamilyStatus | null>(null);
  const [draft, setDraft] = useState<AgyFamilyConfig>(defaultAgyFamilyConfig);
  const [summary, setSummary] = useState<FamilySummary | null>(null);
  const [range, setRange] = useState<FamilyRange>("current_week");
  const [scope, setScope] = useState<SessionScope>("mine");
  const [account, setAccount] = useState<string>("");
  const [manualAccount, setManualAccount] = useState("");
  const [loading, setLoading] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [initialCustom] = useState(defaultCustomInputs);
  const [customStartInput, setCustomStartInput] = useState(initialCustom.start);
  const [customEndInput, setCustomEndInput] = useState(initialCustom.end);
  const [appliedCustomRange, setAppliedCustomRange] = useState<{
    startAt: number;
    endAt: number;
  } | null>(() => ({
    startAt: parseLocalDatetimeInput(initialCustom.start) ?? 0,
    endAt: parseLocalDatetimeInput(initialCustom.end) ?? 0,
  }));

  const savedConfig = status?.config;
  const configured = Boolean(
    savedConfig &&
      savedConfig.enabled &&
      savedConfig.serverUrl.trim() &&
      savedConfig.memberId.trim() &&
      savedConfig.trackedAccounts.length > 0,
  );
  const effectiveAccount =
    account ||
    savedConfig?.trackedAccounts[0] ||
    status?.currentLiveAccount ||
    summary?.accounts[0] ||
    status?.knownLocalAccounts[0] ||
    "all";
  const myMemberId = savedConfig?.memberId ?? "";

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const next = await agyFamilyApi.getStatus();
      setStatus(next);
      setDraft(next.config);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSummary = useCallback(async () => {
    if (!configured) return;
    setSummaryLoading(true);
    try {
      const customRange = range === "custom" ? appliedCustomRange : null;
      const next = await agyFamilyApi.fetchSummary(
        effectiveAccount,
        range,
        scope === "all" ? "all" : undefined,
        customRange?.startAt || undefined,
        customRange?.endAt || undefined,
      );
      setSummary(next);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setSummaryLoading(false);
    }
  }, [configured, effectiveAccount, range, scope, appliedCustomRange]);

  useEffect(() => {
    if (open) void loadStatus();
  }, [open, loadStatus]);

  useEffect(() => {
    if (open && tab === "overview") void loadSummary();
  }, [open, tab, loadSummary]);

  const accountOptions = useMemo(() => {
    const values = new Set<string>([
      ...(savedConfig?.trackedAccounts ?? []),
      ...(summary?.accounts ?? []),
      ...(status?.knownLocalAccounts ?? []),
    ]);
    if (effectiveAccount !== "all") values.add(effectiveAccount);
    return Array.from(values).filter(Boolean).sort();
  }, [
    savedConfig?.trackedAccounts,
    effectiveAccount,
    summary?.accounts,
    status?.knownLocalAccounts,
  ]);

  const sessions = useMemo(() => {
    const all = summary?.sessions ?? [];
    if (scope === "all") return all;
    return all.filter((session) => session.memberId === myMemberId);
  }, [myMemberId, scope, summary?.sessions]);

  const updateDraft = (patch: Partial<AgyFamilyConfig>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const saveConfig = async () => {
    setSaving(true);
    try {
      const saved = await agyFamilyApi.saveConfig(draft);
      setDraft(saved);
      setStatus((current) =>
        current ? { ...current, config: saved } : current,
      );
      toast.success(t("usage.agyFamily.messages.saved"));
    } catch (error) {
      toast.error(String(error));
    } finally {
      setSaving(false);
    }
  };

  const testConnection = async () => {
    setTesting(true);
    try {
      const message = await agyFamilyApi.testConnection(
        draft.serverUrl,
        draft.apiKey,
      );
      toast.success(message);
    } catch (error) {
      toast.error(String(error));
    } finally {
      setTesting(false);
    }
  };

  const syncNow = async () => {
    setSyncing(true);
    try {
      const report = await agyFamilyApi.syncNow(true);
      if (report.errors.length > 0) {
        toast.warning(report.errors.join("\n"));
      } else {
        toast.success(
          t("usage.agyFamily.messages.synced", {
            accounts: report.accountsReported,
            slices: report.slicesReported,
          }),
        );
      }
      await loadStatus();
      await loadSummary();
    } catch (error) {
      toast.error(String(error));
    } finally {
      setSyncing(false);
    }
  };

  const resetQuota = async () => {
    setResetting(true);
    try {
      const report = await agyFamilyApi.resetQuota();
      toast.success(
        t("usage.agyFamily.resetQuota.done", {
          count: report.removedDeltas,
        }),
      );
      if (report.accountsSkipped.length > 0) {
        toast.warning(
          t("usage.agyFamily.resetQuota.skipped", {
            accounts: report.accountsSkipped.join(", "),
          }),
        );
      }
      if (report.sync.errors.length > 0) {
        toast.warning(report.sync.errors.join("\n"));
      }
      await loadStatus();
      await loadSummary();
    } catch (error) {
      toast.error(String(error));
    } finally {
      setResetting(false);
      setResetConfirmOpen(false);
    }
  };

  const toggleAccount = (accountKey: string, checked: boolean) => {
    const next = new Set(draft.trackedAccounts);
    if (checked) next.add(accountKey);
    else next.delete(accountKey);
    updateDraft({ trackedAccounts: Array.from(next).sort() });
  };

  const addManualAccount = () => {
    const normalized = manualAccount.trim().toLowerCase();
    if (!normalized) return;
    toggleAccount(normalized, true);
    setManualAccount("");
  };

  const quota = summary?.latestQuota;
  const myUsage = summary?.myUsage;
  const weeklyQuotaCap =
    savedConfig?.weeklyQuotaPctLimit != null &&
    savedConfig.weeklyQuotaPctLimit > 0
      ? savedConfig.weeklyQuotaPctLimit
      : null;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        width={680}
        closeLabel={t("common.close")}
        className="sm:max-w-[680px]"
      >
        <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <Users className="h-5 w-5" strokeWidth={1.7} />
            {t("usage.agyFamily.title")}
          </SheetTitle>
          <SheetDescription>
            {t("usage.agyFamily.description")}
          </SheetDescription>
        </SheetHeader>
        <div className="border-b border-border px-6 py-3">
          <SegmentedControl
            size="sm"
            aria-label={t("usage.agyFamily.title")}
            value={tab}
            onValueChange={setTab}
            items={[
              { value: "overview", label: t("usage.agyFamily.tabs.overview") },
              { value: "settings", label: t("usage.agyFamily.tabs.settings") },
            ]}
          />
        </div>
        <SheetBody className="flex flex-col gap-5 px-6 py-5">
          {loading ? (
            <div className="flex justify-end">
              <Loader2 className="h-4 w-4 motion-safe:animate-spin text-fg-2" />
            </div>
          ) : null}
          {tab === "overview" ? (
            <>
              {status?.problem ? (
                <Notice tone="warning" title={status.problem} />
              ) : null}
              {!configured ? (
                <section className="flex flex-col items-start gap-3 rounded-panel border border-dashed border-border-strong p-5">
                  <h3 className="m-0 text-strong font-semibold text-fg-1">
                    {t("usage.agyFamily.empty.title")}
                  </h3>
                  <p className="m-0 text-body text-fg-2">
                    {t("usage.agyFamily.empty.description")}
                  </p>
                  <Button onClick={() => setTab("settings")}>
                    {t("usage.agyFamily.empty.goSettings")}
                  </Button>
                </section>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={effectiveAccount} onValueChange={setAccount}>
                      <SelectTrigger
                        className="h-8 min-w-[210px]"
                        aria-label={t("usage.agyFamily.account")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {accountOptions.length === 0 ? (
                          <SelectItem value="all">
                            {t("usage.agyFamily.ranges.all")}
                          </SelectItem>
                        ) : null}
                        {accountOptions.map((value) => (
                          <SelectItem key={value} value={value}>
                            {value}
                            {value === status?.currentLiveAccount
                              ? ` (${t("usage.agyFamily.config.currentLive")})`
                              : ""}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <SegmentedControl
                      size="sm"
                      aria-label={t("usage.agyFamily.range")}
                      value={range}
                      onValueChange={setRange}
                      items={[
                        {
                          value: "current_week",
                          label: t("usage.agyFamily.ranges.currentWeek"),
                        },
                        {
                          value: "today",
                          label: t("usage.agyFamily.ranges.today"),
                        },
                        { value: "7d", label: t("usage.agyFamily.ranges.7d") },
                        {
                          value: "5h",
                          label: t("usage.agyFamily.ranges.5h"),
                        },
                        {
                          value: "24h",
                          label: t("usage.agyFamily.ranges.24h"),
                        },
                        {
                          value: "custom",
                          label: t("usage.agyFamily.ranges.custom"),
                        },
                      ]}
                    />
                    <Button
                      variant="secondary"
                      className="h-8"
                      disabled={syncing}
                      onClick={() => void syncNow()}
                    >
                      {syncing ? (
                        <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      {t("usage.agyFamily.actions.syncNow")}
                    </Button>
                    <Button
                      variant="secondary"
                      className="h-8"
                      disabled={!configured || syncing || resetting}
                      onClick={() => setResetConfirmOpen(true)}
                    >
                      {resetting ? (
                        <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      {t("usage.agyFamily.actions.resetQuota")}
                    </Button>
                    <Button
                      variant="quiet"
                      className="h-8"
                      onClick={() =>
                        void settingsApi.openExternal(
                          savedConfig?.serverUrl ?? "",
                        )
                      }
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {t("usage.agyFamily.actions.openWeb")}
                    </Button>
                  </div>

                  {range === "custom" ? (
                    <div className="flex flex-wrap items-center gap-2 rounded-panel border border-border p-2">
                      <Input
                        type="datetime-local"
                        className="h-8 w-[190px]"
                        value={customStartInput}
                        onChange={(event) =>
                          setCustomStartInput(event.target.value)
                        }
                      />
                      <span className="text-fg-2">~</span>
                      <Input
                        type="datetime-local"
                        className="h-8 w-[190px]"
                        value={customEndInput}
                        onChange={(event) =>
                          setCustomEndInput(event.target.value)
                        }
                      />
                      <Button
                        className="h-8"
                        onClick={() => {
                          const startAt =
                            parseLocalDatetimeInput(customStartInput);
                          const endAt = parseLocalDatetimeInput(customEndInput);
                          if (!startAt || !endAt) return;
                          setAppliedCustomRange({
                            startAt: Math.min(startAt, endAt),
                            endAt: Math.max(startAt, endAt),
                          });
                        }}
                      >
                        {t("usage.agyFamily.customRange.query")}
                      </Button>
                      {(["1h", "3h", "5h", "today", "yesterday"] as const).map(
                        (preset) => (
                          <Button
                            key={preset}
                            variant="secondary"
                            className="h-8"
                            onClick={() => {
                              const now = Math.floor(Date.now() / 1000);
                              let startAt = now - 3 * 3600;
                              let endAt = now;
                              if (preset === "1h") startAt = now - 3600;
                              if (preset === "5h") startAt = now - 5 * 3600;
                              if (preset === "today") {
                                const day = new Date();
                                day.setHours(0, 0, 0, 0);
                                startAt = Math.floor(day.getTime() / 1000);
                              }
                              if (preset === "yesterday") {
                                const day = new Date();
                                day.setHours(0, 0, 0, 0);
                                day.setDate(day.getDate() - 1);
                                startAt = Math.floor(day.getTime() / 1000);
                                endAt = startAt + 86400;
                              }
                              setCustomStartInput(
                                toLocalDatetimeInput(startAt),
                              );
                              setCustomEndInput(toLocalDatetimeInput(endAt));
                              setAppliedCustomRange({ startAt, endAt });
                            }}
                          >
                            {t(`usage.agyFamily.customRange.presets.${preset}`)}
                          </Button>
                        ),
                      )}
                    </div>
                  ) : null}

                  {summary?.windowStart && summary?.windowEnd ? (
                    <p className="m-0 -mt-1 text-caption text-fg-2">
                      {t("usage.agyFamily.windowRange", {
                        start: formatUnixDateTime(summary.windowStart),
                        end: formatUnixDateTime(summary.windowEnd),
                      })}
                      {summary.rangeQuotaDelta?.length
                        ? ` · ${summary.rangeQuotaDelta.map((tier) => `${agyFamilyTierLabel(t, tier.tierName)} ${tier.startUsedPct.toFixed(1)}%→${tier.endUsedPct.toFixed(1)}%`).join(", ")}`
                        : ""}
                    </p>
                  ) : null}
                  {summary?.members.some((member) =>
                    member.weeklyQuotaTiers.some(
                      (tier) => (tier.baselineUsedPct ?? 0) > 0.05,
                    ),
                  ) ? (
                    <p className="m-0 -mt-1 text-caption text-fg-2">
                      {t("usage.agyFamily.baselineNote")}
                    </p>
                  ) : null}

                  {summaryLoading && !summary ? (
                    <div className="flex justify-center py-10">
                      <Loader2 className="h-5 w-5 motion-safe:animate-spin text-fg-2" />
                    </div>
                  ) : summary ? (
                    <>
                      <section className="flex flex-col gap-2">
                        <h3 className={settingsGroupTitleClass}>
                          {t("usage.agyFamily.quota.title")}
                        </h3>
                        {quota && quota.tiers.length > 0 ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            {quota.tiers.map((tier) => (
                              <div
                                key={tier.name}
                                className="rounded-panel border border-border p-3"
                              >
                                <div className="flex items-center justify-between gap-3">
                                  <span className="text-body font-medium text-fg-1">
                                    {agyFamilyTierLabel(t, tier.name)}
                                  </span>
                                  <span className="text-caption tabular-nums text-fg-2">
                                    {t("usage.agyFamily.quota.remaining", {
                                      pct: tier.remainingPct.toFixed(1),
                                    })}
                                  </span>
                                </div>
                                <div className="mt-2 h-2 overflow-hidden rounded-full bg-subtle">
                                  <div
                                    className={cn(
                                      "h-full rounded-full",
                                      tier.remainingPct <= 10
                                        ? "bg-destructive"
                                        : tier.remainingPct <= 25
                                          ? "bg-warning"
                                          : "bg-action",
                                    )}
                                    style={{ width: `${tier.remainingPct}%` }}
                                  />
                                </div>
                                <div className="mt-2 text-caption text-fg-2">
                                  {tier.resetsAt
                                    ? t("usage.agyFamily.quota.resets", {
                                        time: new Date(
                                          tier.resetsAt,
                                        ).toLocaleString(),
                                      })
                                    : t("usage.agyFamily.quota.noReset")}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="m-0 text-body text-fg-2">
                            {t("usage.agyFamily.quota.empty")}
                          </p>
                        )}
                        {(summary.untracked ?? []).some(
                          (pool) => pool.untrackedUsd != null,
                        ) ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            {(summary.untracked ?? [])
                              .filter((pool) => pool.untrackedUsd != null)
                              .map((pool) => (
                                <div
                                  key={pool.pool}
                                  className="rounded-panel border border-dashed border-border-strong p-3"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="text-body font-medium text-fg-1">
                                      {t("usage.agyFamily.untracked.title")}
                                      {" · "}
                                      {pool.pool === "third_party"
                                        ? t(
                                            "usage.agyFamily.untracked.thirdParty",
                                          )
                                        : t("usage.agyFamily.untracked.gemini")}
                                    </span>
                                    <span className="text-caption tabular-nums text-fg-2">
                                      {formatUsd(pool.untrackedUsd ?? 0)}
                                      {pool.untrackedPct != null
                                        ? ` · ${pool.untrackedPct.toFixed(1)}%`
                                        : ""}
                                    </span>
                                  </div>
                                </div>
                              ))}
                          </div>
                        ) : null}
                      </section>

                      <section className="grid gap-3 sm:grid-cols-4">
                        {[
                          [
                            t("usage.agyFamily.my.cost"),
                            formatUsd(myUsage?.totalCostUsd ?? 0),
                          ],
                          [
                            t("usage.agyFamily.my.tokens"),
                            formatCompactNumber(
                              myUsage?.totalTokens ?? 0,
                              i18n.language,
                            ),
                          ],
                          [
                            t("usage.agyFamily.my.share"),
                            `${(myUsage?.costSharePct ?? 0).toFixed(1)}%`,
                          ],
                          [
                            t("usage.agyFamily.my.weeklyQuotaUsed"),
                            `${(myUsage?.maxWeeklyQuotaUsedPct ?? 0).toFixed(1)}%${weeklyQuotaCap != null ? ` / ${weeklyQuotaCap.toFixed(0)}%` : ""}`,
                          ],
                        ].map(([label, value]) => (
                          <div
                            key={label}
                            className={cn(
                              "rounded-panel border border-border p-3",
                              label ===
                                t("usage.agyFamily.my.weeklyQuotaUsed") &&
                                weeklyQuotaCap != null &&
                                (myUsage?.maxWeeklyQuotaUsedPct ?? 0) >=
                                  weeklyQuotaCap &&
                                "border-destructive/50 bg-destructive/5",
                            )}
                          >
                            <div className="text-caption text-fg-2">
                              {label}
                            </div>
                            <div className="mt-1 text-title font-semibold tabular-nums text-fg-1">
                              {value}
                            </div>
                          </div>
                        ))}
                      </section>

                      <section className="flex flex-col gap-2">
                        <h3 className={settingsGroupTitleClass}>
                          {t("usage.agyFamily.timeline.title")}
                        </h3>
                        {(summary.timeline ?? []).length === 0 ? (
                          <p className="m-0 rounded-panel border border-dashed border-border p-4 text-center text-body text-fg-2">
                            {t("usage.agyFamily.timeline.empty")}
                          </p>
                        ) : (
                          <div className="rounded-panel border border-border p-3">
                            {(() => {
                              const buckets = [
                                ...(summary.timeline ?? []),
                              ].sort((a, b) => b.bucketStart - a.bucketStart);
                              const memberIds = Array.from(
                                new Set(
                                  buckets.flatMap((bucket) =>
                                    bucket.members.map(
                                      (member) => member.memberId,
                                    ),
                                  ),
                                ),
                              );
                              const memberColors =
                                agyFamilyMemberColors(memberIds);
                              const timelineColor = (memberId: string) =>
                                memberColors.get(memberId) ?? "currentColor";
                              const maxCost = Math.max(
                                0,
                                ...buckets.map((bucket) => bucket.totalCostUsd),
                              );
                              return (
                                <>
                                  <div className="mb-2 flex flex-wrap gap-1.5">
                                    {memberIds.map((id) => (
                                      <span
                                        key={id}
                                        className="rounded-full bg-subtle px-2 py-0.5 text-caption"
                                        style={{
                                          color: timelineColor(id),
                                        }}
                                      >
                                        ● {id}
                                      </span>
                                    ))}
                                  </div>
                                  {buckets.map((bucket) => {
                                    const total = Math.max(
                                      bucket.totalCostUsd,
                                      0.000001,
                                    );
                                    return (
                                      <div
                                        key={bucket.bucketStart}
                                        className="grid gap-2 border-t border-border py-2 first:border-t-0 sm:grid-cols-[130px_1fr_auto] sm:items-center"
                                      >
                                        <button
                                          type="button"
                                          className="text-start text-caption font-medium text-action hover:underline"
                                          onClick={() => {
                                            setRange("custom");
                                            setCustomStartInput(
                                              toLocalDatetimeInput(
                                                bucket.bucketStart,
                                              ),
                                            );
                                            setCustomEndInput(
                                              toLocalDatetimeInput(
                                                bucket.bucketEnd,
                                              ),
                                            );
                                            setAppliedCustomRange({
                                              startAt: bucket.bucketStart,
                                              endAt: bucket.bucketEnd,
                                            });
                                          }}
                                        >
                                          {hourRangeLabel(
                                            bucket.bucketStart,
                                            bucket.bucketEnd,
                                          )}
                                        </button>
                                        <div>
                                          <div
                                            className="mb-1 flex h-2 overflow-hidden rounded-full bg-subtle"
                                            style={{
                                              width: `${Math.max(8, maxCost > 0 ? (bucket.totalCostUsd / maxCost) * 100 : 0)}%`,
                                            }}
                                          >
                                            {bucket.members.map((member) => (
                                              <span
                                                key={member.memberId}
                                                style={{
                                                  width: `${Math.max(2, (member.totalCostUsd / total) * 100)}%`,
                                                  background: timelineColor(
                                                    member.memberId,
                                                  ),
                                                }}
                                              />
                                            ))}
                                          </div>
                                          <div className="flex flex-wrap gap-1.5">
                                            {bucket.members.map((member) => (
                                              <span
                                                key={member.memberId}
                                                className="rounded-full bg-subtle px-2 py-0.5 text-caption"
                                                style={{
                                                  color: timelineColor(
                                                    member.memberId,
                                                  ),
                                                }}
                                              >
                                                ● {member.memberName} ·{" "}
                                                {formatUsd(member.totalCostUsd)}{" "}
                                                (
                                                {(
                                                  (member.totalCostUsd /
                                                    total) *
                                                  100
                                                ).toFixed(0)}
                                                %) · {member.requestCount}
                                                {bucket.source ===
                                                "slices_fallback"
                                                  ? ` ${t("usage.agyFamily.timeline.fallback")}`
                                                  : ""}
                                              </span>
                                            ))}
                                          </div>
                                        </div>
                                        <div className="text-end text-caption tabular-nums text-fg-2">
                                          {formatUsd(bucket.totalCostUsd)} ·{" "}
                                          {formatCompactNumber(
                                            bucket.totalTokens,
                                            i18n.language,
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </>
                              );
                            })()}
                          </div>
                        )}
                      </section>

                      <section className="flex flex-col gap-2">
                        <h3 className={settingsGroupTitleClass}>
                          {t("usage.agyFamily.members.title")}
                        </h3>
                        <div className="overflow-x-auto rounded-panel border border-border">
                          <table className="w-full text-body">
                            <thead className="bg-subtle text-caption text-fg-2">
                              <tr>
                                <th className="px-3 py-2 text-start font-medium">
                                  {t("usage.agyFamily.members.member")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.members.cost")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.members.share")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.members.tokens")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.members.sessions")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.members.quota")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.members.weeklyQuota")}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {summary.members.map((member) => (
                                <tr
                                  key={member.memberId}
                                  className="border-t border-border"
                                >
                                  <td className="px-3 py-2 font-medium text-fg-1">
                                    {member.memberName}
                                    {member.memberId ===
                                    savedConfig?.memberId ? (
                                      <span className="ms-1 text-caption text-fg-2">
                                        {t("usage.agyFamily.members.me")}
                                      </span>
                                    ) : null}
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    {formatUsd(member.totalCostUsd)}
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    {member.costSharePct.toFixed(1)}%
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    {formatCompactNumber(
                                      member.totalTokens,
                                      i18n.language,
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    {member.sessionCount}
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    {member.quotaDelta5hPct.toFixed(1)}% /{" "}
                                    {member.quotaDeltaWeeklyPct.toFixed(1)}%
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    <div className="flex items-center justify-end gap-1">
                                      <span
                                        className={cn(
                                          weeklyQuotaCap != null &&
                                            member.maxWeeklyQuotaUsedPct >=
                                              weeklyQuotaCap &&
                                            "font-semibold text-destructive",
                                        )}
                                      >
                                        {member.maxWeeklyQuotaUsedPct.toFixed(
                                          1,
                                        )}
                                        %
                                      </span>
                                      {weeklyQuotaCap != null &&
                                      member.maxWeeklyQuotaUsedPct >=
                                        weeklyQuotaCap ? (
                                        <span className="rounded bg-destructive px-1 py-0.5 text-[10px] font-medium text-destructive-foreground">
                                          {t(
                                            "usage.agyFamily.members.capReached",
                                          )}
                                        </span>
                                      ) : null}
                                    </div>
                                    {member.weeklyQuotaTiers.length > 0 ? (
                                      <div className="mt-0.5 text-caption text-fg-2">
                                        {member.weeklyQuotaTiers
                                          .map(
                                            (tier) =>
                                              `${isAgyThirdPartyTier(tier.tierName) ? "Claude/GPT" : "Gemini"} ${tier.memberUsedPct.toFixed(1)}%`,
                                          )
                                          .join(" · ")}
                                      </div>
                                    ) : null}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </section>

                      {(summary.devices ?? []).length > 0 ? (
                        <section className="flex flex-col gap-2">
                          <h3 className={settingsGroupTitleClass}>
                            {t("usage.agyFamily.devices.title")}
                          </h3>
                          <div className="flex flex-col gap-1 rounded-panel border border-border p-2">
                            {(summary.devices ?? []).map((device) => {
                              const offline =
                                device.seenAt > 0 &&
                                Date.now() / 1000 - device.seenAt > 900;
                              return (
                                <div
                                  key={`${device.memberId}:${device.deviceId}`}
                                  className="flex items-center gap-2 px-1 py-0.5 text-caption"
                                >
                                  <span
                                    className={cn(
                                      "h-2 w-2 shrink-0 rounded-full",
                                      offline ? "bg-destructive" : "bg-action",
                                    )}
                                  />
                                  <span className="font-medium text-fg-1">
                                    {device.memberName}
                                  </span>
                                  <span className="truncate text-fg-2">
                                    {device.deviceName || device.deviceId}
                                  </span>
                                  <span className="shrink-0 text-fg-2">
                                    {device.clientVersion ||
                                      t(
                                        "usage.agyFamily.devices.legacyVersion",
                                      )}
                                  </span>
                                  <span className="ml-auto shrink-0 text-fg-2">
                                    {offline
                                      ? `${t("usage.agyFamily.devices.offline")} · `
                                      : ""}
                                    {formatUnixDateTime(device.seenAt)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </section>
                      ) : null}

                      {(summary.unattributed ?? []).length > 0 ? (
                        <section className="flex flex-col gap-2">
                          <h3 className={settingsGroupTitleClass}>
                            {t("usage.agyFamily.unattributed.title")}
                          </h3>
                          <div className="flex flex-col gap-1 rounded-panel border border-border p-2">
                            {(summary.unattributed ?? []).map((entry) => (
                              <div
                                key={entry.memberId}
                                className="flex items-center gap-2 px-1 py-0.5 text-caption"
                              >
                                <span className="font-medium text-fg-1">
                                  {entry.memberName}
                                </span>
                                <span className="text-fg-2">
                                  {t("usage.agyFamily.unattributed.requests", {
                                    count: entry.requestCount,
                                  })}
                                </span>
                                <span className="tabular-nums text-fg-1">
                                  {formatUsd(entry.totalCostUsd)}
                                </span>
                                {entry.assignedTo ? (
                                  <span className="truncate text-fg-2">
                                    {t(
                                      "usage.agyFamily.unattributed.assignedTo",
                                      { account: entry.assignedTo },
                                    )}
                                  </span>
                                ) : null}
                                <span className="ml-auto shrink-0 text-fg-2">
                                  {formatUnixDateTime(entry.lastSeenAt)}
                                </span>
                              </div>
                            ))}
                          </div>
                          <p className="m-0 text-caption text-fg-2">
                            {t("usage.agyFamily.unattributed.hint")}
                          </p>
                        </section>
                      ) : null}

                      <section className="flex flex-col gap-2">
                        <div className="flex items-center justify-between gap-3">
                          <h3 className={settingsGroupTitleClass}>
                            {t("usage.agyFamily.sessions.title")}
                          </h3>
                          <SegmentedControl
                            size="sm"
                            aria-label={t("usage.agyFamily.sessions.scope")}
                            value={scope}
                            onValueChange={setScope}
                            items={[
                              {
                                value: "mine",
                                label: t("usage.agyFamily.sessions.mine"),
                              },
                              {
                                value: "all",
                                label: t("usage.agyFamily.sessions.all"),
                              },
                            ]}
                          />
                        </div>
                        <div className="overflow-x-auto rounded-panel border border-border">
                          <table className="w-full text-body">
                            <thead className="bg-subtle text-caption text-fg-2">
                              <tr>
                                <th className="px-3 py-2 text-start font-medium">
                                  {t("usage.agyFamily.sessions.session")}
                                </th>
                                <th className="px-3 py-2 text-start font-medium">
                                  {t("usage.agyFamily.sessions.member")}
                                </th>
                                <th className="px-3 py-2 text-start font-medium">
                                  {t("usage.agyFamily.sessions.model")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.sessions.tokens")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.sessions.cost")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.sessions.quota")}
                                </th>
                                <th className="px-3 py-2 text-end font-medium">
                                  {t("usage.agyFamily.sessions.active")}
                                </th>
                              </tr>
                            </thead>
                            <tbody>
                              {sessions.slice(0, 20).map((session) => (
                                <tr
                                  key={`${session.memberId}:${session.sessionId}`}
                                  className="border-t border-border"
                                >
                                  <td className="max-w-[110px] truncate px-3 py-2 font-mono text-caption text-fg-1">
                                    {session.sessionId.slice(0, 10)}
                                  </td>
                                  <td className="px-3 py-2">
                                    {session.memberName}
                                  </td>
                                  <td className="max-w-[130px] truncate px-3 py-2">
                                    {session.model}
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    {formatCompactNumber(
                                      session.totalTokens,
                                      i18n.language,
                                    )}
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    {formatUsd(session.totalCostUsd)}
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums">
                                    {session.quotaDelta5hPct.toFixed(1)}% /{" "}
                                    {session.quotaDeltaWeeklyPct.toFixed(1)}%
                                  </td>
                                  <td className="px-3 py-2 text-end text-caption text-fg-2">
                                    {formatUnixDateTime(session.lastSeenAt)}
                                  </td>
                                </tr>
                              ))}
                              {sessions.length === 0 ? (
                                <tr className="border-t border-border">
                                  <td
                                    colSpan={7}
                                    className="px-3 py-6 text-center text-fg-2"
                                  >
                                    {t("usage.agyFamily.sessions.empty")}
                                  </td>
                                </tr>
                              ) : null}
                            </tbody>
                          </table>
                        </div>
                      </section>
                    </>
                  ) : (
                    <p className="m-0 text-body text-fg-2">
                      {t("usage.agyFamily.empty.summary")}
                    </p>
                  )}
                </>
              )}
            </>
          ) : (
            <>
              <section className="flex flex-col gap-2">
                <h3 className={settingsGroupTitleClass}>
                  {t("usage.agyFamily.config.connection")}
                </h3>
                <div className={settingsCardClass}>
                  <SwitchRow
                    label={t("usage.agyFamily.config.enabled")}
                    checked={draft.enabled}
                    onChange={(enabled) => updateDraft({ enabled })}
                  />
                  <Field label={t("usage.agyFamily.config.serverUrl")}>
                    <Input
                      value={draft.serverUrl}
                      placeholder="https://agy-family-usage.example.workers.dev"
                      onChange={(event) =>
                        updateDraft({ serverUrl: event.target.value })
                      }
                    />
                  </Field>
                  <Field label={t("usage.agyFamily.config.apiKey")}>
                    <Input
                      type="password"
                      value={draft.apiKey}
                      onChange={(event) =>
                        updateDraft({ apiKey: event.target.value })
                      }
                    />
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t("usage.agyFamily.config.memberName")}>
                      <Input
                        value={draft.memberName}
                        onChange={(event) =>
                          updateDraft({ memberName: event.target.value })
                        }
                      />
                    </Field>
                    <Field label={t("usage.agyFamily.config.memberId")}>
                      <Input
                        value={draft.memberId}
                        onChange={(event) =>
                          updateDraft({ memberId: event.target.value })
                        }
                      />
                    </Field>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t("usage.agyFamily.config.reportInterval")}>
                      <Input
                        type="number"
                        min={60}
                        max={86400}
                        value={draft.reportIntervalSecs || ""}
                        onChange={(event) =>
                          updateDraft({
                            reportIntervalSecs: Math.max(
                              0,
                              Math.floor(Number(event.target.value) || 0),
                            ),
                          })
                        }
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {REPORT_INTERVAL_PRESETS.map((preset) => (
                          <Button
                            key={preset.seconds}
                            type="button"
                            size="compact"
                            variant="neutral"
                            aria-pressed={
                              draft.reportIntervalSecs === preset.seconds
                            }
                            className={cn(
                              "px-2.5",
                              draft.reportIntervalSecs === preset.seconds &&
                                "border-fg-1 bg-selected font-semibold",
                            )}
                            onClick={() =>
                              updateDraft({
                                reportIntervalSecs: preset.seconds,
                              })
                            }
                          >
                            {preset.label}
                          </Button>
                        ))}
                      </div>
                      <p className="m-0 text-caption text-fg-2">
                        {t("usage.agyFamily.config.reportIntervalHint")}
                      </p>
                    </Field>
                    <SwitchRow
                      label={t("usage.agyFamily.config.sampleQuota")}
                      checked={draft.sampleQuotaOnSync}
                      onChange={(sampleQuotaOnSync) =>
                        updateDraft({ sampleQuotaOnSync })
                      }
                    />
                  </div>
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h3 className={settingsGroupTitleClass}>
                  {t("usage.agyFamily.config.trackedAccounts")}
                </h3>
                <div className={settingsCardClass}>
                  <p className="m-0 text-caption text-fg-2">
                    {t("usage.agyFamily.config.trackedHint")}
                  </p>
                  {Array.from(
                    new Set([
                      ...(status?.knownLocalAccounts ?? []),
                      ...draft.trackedAccounts,
                    ]),
                  )
                    .sort()
                    .map((accountKey) => (
                      <label
                        key={accountKey}
                        className="flex items-center gap-2 text-body text-fg-1"
                      >
                        <Checkbox
                          checked={draft.trackedAccounts.includes(accountKey)}
                          onCheckedChange={(checked) =>
                            toggleAccount(accountKey, checked)
                          }
                        />
                        <span className="truncate">{accountKey}</span>
                        {status?.currentLiveAccount === accountKey ? (
                          <span className="text-caption text-success-text">
                            {t("usage.agyFamily.config.currentLive")}
                          </span>
                        ) : null}
                      </label>
                    ))}
                  <div className="flex gap-2">
                    <Input
                      value={manualAccount}
                      placeholder="name@gmail.com"
                      onChange={(event) => setManualAccount(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") addManualAccount();
                      }}
                    />
                    <Button variant="secondary" onClick={addManualAccount}>
                      {t("usage.agyFamily.actions.addAccount")}
                    </Button>
                  </div>
                </div>
              </section>

              <section className="flex flex-col gap-2">
                <h3 className={settingsGroupTitleClass}>
                  {t("usage.agyFamily.config.alerts")}
                </h3>
                <div className={settingsCardClass}>
                  <SwitchRow
                    label={t("usage.agyFamily.config.alertsEnabled")}
                    checked={draft.alertsEnabled}
                    onChange={(alertsEnabled) => updateDraft({ alertsEnabled })}
                  />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={t("usage.agyFamily.config.weeklyQuotaPct")}>
                      <NumberInput
                        value={draft.weeklyQuotaPctLimit}
                        onChange={(weeklyQuotaPctLimit) =>
                          updateDraft({ weeklyQuotaPctLimit })
                        }
                      />
                      <span className="text-caption text-fg-2">
                        {t("usage.agyFamily.config.weeklyQuotaHint")}
                      </span>
                    </Field>
                    <Field label={t("usage.agyFamily.config.dailyCost")}>
                      <NumberInput
                        value={draft.dailyCostLimitUsd}
                        onChange={(dailyCostLimitUsd) =>
                          updateDraft({ dailyCostLimitUsd })
                        }
                      />
                    </Field>
                    <Field label={t("usage.agyFamily.config.weeklyCost")}>
                      <NumberInput
                        value={draft.weeklyCostLimitUsd}
                        onChange={(weeklyCostLimitUsd) =>
                          updateDraft({ weeklyCostLimitUsd })
                        }
                      />
                    </Field>
                    <Field label={t("usage.agyFamily.config.dailyTokens")}>
                      <NumberInput
                        step="1"
                        value={draft.dailyTokenLimit}
                        onChange={(dailyTokenLimit) =>
                          updateDraft({ dailyTokenLimit })
                        }
                      />
                    </Field>
                    <Field label={t("usage.agyFamily.config.sharePct")}>
                      <NumberInput
                        value={draft.sharePctLimit}
                        onChange={(sharePctLimit) =>
                          updateDraft({ sharePctLimit })
                        }
                      />
                    </Field>
                    <Field label={t("usage.agyFamily.config.lowQuota")}>
                      <NumberInput
                        value={draft.lowQuotaRemainingPct}
                        onChange={(lowQuotaRemainingPct) =>
                          updateDraft({ lowQuotaRemainingPct })
                        }
                      />
                    </Field>
                    <Field label={t("usage.agyFamily.config.cooldown")}>
                      <Input
                        type="number"
                        min={1}
                        max={1440}
                        value={draft.alertCooldownMins}
                        onChange={(event) =>
                          updateDraft({
                            alertCooldownMins: Number(event.target.value) || 30,
                          })
                        }
                      />
                    </Field>
                  </div>
                  <Button
                    variant="secondary"
                    className="self-start"
                    onClick={() => {
                      void agyFamilyApi
                        .emitTestAlert()
                        .then(() =>
                          toast.success(t("usage.agyFamily.messages.testSent")),
                        )
                        .catch((error) => toast.error(String(error)));
                    }}
                  >
                    {t("usage.agyFamily.actions.testAlert")}
                  </Button>
                </div>
              </section>

              <div className="sticky bottom-0 -mx-1 flex items-center justify-end gap-2 bg-surface px-1 py-2">
                {status?.lastReportError ? (
                  <span className="me-auto max-w-[320px] truncate text-caption text-warning-text">
                    {status.lastReportError}
                  </span>
                ) : null}
                <Button
                  variant="secondary"
                  disabled={testing}
                  onClick={() => void testConnection()}
                >
                  {testing ? (
                    <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                  ) : null}
                  {t("usage.agyFamily.actions.testConnection")}
                </Button>
                <Button disabled={saving} onClick={() => void saveConfig()}>
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                  ) : null}
                  {t("usage.agyFamily.actions.save")}
                </Button>
              </div>
            </>
          )}
        </SheetBody>
        <ConfirmDialog
          isOpen={resetConfirmOpen}
          title={t("usage.agyFamily.resetQuota.title")}
          message={t("usage.agyFamily.resetQuota.message")}
          confirmText={t("usage.agyFamily.resetQuota.confirm")}
          variant="destructive"
          pending={resetting}
          onConfirm={() => void resetQuota()}
          onCancel={() => setResetConfirmOpen(false)}
        />
      </SheetContent>
    </Sheet>
  );
}
