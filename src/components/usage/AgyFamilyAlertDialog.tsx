import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useTauriEvent } from "@/hooks/useTauriEvent";
import { agyFamilyApi } from "@/lib/api";
import type { AgyFamilyAlertEvent } from "@/lib/api/agyFamily";
import { cn } from "@/lib/utils";
import { agyFamilyTierLabel, formatUnixDateTime } from "./agyFamilyFormat";

interface AgyFamilyAlertDialogProps {
  onOpenFamilyUsage?: () => void;
}

export function AgyFamilyAlertDialog({
  onOpenFamilyUsage,
}: AgyFamilyAlertDialogProps) {
  const { t } = useTranslation();
  const [queue, setQueue] = useState<AgyFamilyAlertEvent[]>([]);
  const event = queue[0] ?? null;

  useEffect(() => {
    agyFamilyApi
      .takePendingAlerts()
      .then((items) => {
        if (items.length === 0) return;
        setQueue((current) => {
          const known = new Set(
            current.map((item) => `${item.triggeredAt}:${item.accountKey}`),
          );
          const additions = items.filter((item) => {
            const key = `${item.triggeredAt}:${item.accountKey}`;
            if (known.has(key)) return false;
            known.add(key);
            return true;
          });
          return [...current, ...additions];
        });
      })
      .catch(() => {});
  }, []);

  useTauriEvent<AgyFamilyAlertEvent>("agy-family-alert", (payload) => {
    setQueue((current) =>
      current.some(
        (item) =>
          item.triggeredAt === payload.triggeredAt &&
          item.accountKey === payload.accountKey,
      )
        ? current
        : [...current, payload],
    );
  });

  const close = () => setQueue((current) => current.slice(1));
  const critical = event?.alerts.some((alert) => alert.severity === "critical");

  return (
    <Dialog
      open={event !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent zIndex="alert" className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle
              className={cn(
                "h-5 w-5",
                critical ? "text-destructive" : "text-warning-text",
              )}
              strokeWidth={1.8}
            />
            {t("usage.agyFamily.alert.title")}
          </DialogTitle>
          <DialogDescription>
            {event
              ? t("usage.agyFamily.alert.subtitle", {
                  account: event.accountKey,
                  time: formatUnixDateTime(event.triggeredAt),
                })
              : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-auto flex-col gap-3 overflow-y-auto px-6 py-2">
          {event?.alerts.map((alert) => (
            <section
              key={alert.key}
              className={cn(
                "rounded-card border p-3",
                alert.severity === "critical"
                  ? "border-destructive/40 bg-destructive/5"
                  : "border-border bg-subtle/40",
              )}
            >
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={
                    alert.kind === "low_quota" ||
                    alert.kind === "weekly_quota_pct"
                      ? "destructive"
                      : "secondary"
                  }
                >
                  {alert.kind === "low_quota"
                    ? t("usage.agyFamily.alert.lowQuota")
                    : alert.kind === "weekly_quota_pct"
                      ? t("usage.agyFamily.alert.weeklyQuotaCap")
                      : t("usage.agyFamily.alert.personalThreshold")}
                </Badge>
                <h3 className="text-strong font-semibold text-fg-1">
                  {alert.tierName
                    ? agyFamilyTierLabel(t, alert.tierName)
                    : alert.title}
                </h3>
              </div>
              <p className="mt-2 text-body text-fg-1">{alert.message}</p>
              <p className="mt-2 text-caption text-fg-2">
                {t("usage.agyFamily.alert.currentVsThreshold", {
                  current: alert.currentValue.toFixed(1),
                  threshold: alert.threshold.toFixed(1),
                })}
              </p>
            </section>
          ))}
        </div>
        <DialogFooter>
          <Button variant="quiet" onClick={close}>
            {t("usage.agyFamily.alert.acknowledge")}
          </Button>
          <Button
            onClick={() => {
              close();
              onOpenFamilyUsage?.();
            }}
          >
            {t("usage.agyFamily.alert.viewFamily")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
