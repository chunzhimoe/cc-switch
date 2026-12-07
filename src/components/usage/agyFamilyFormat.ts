import type { TFunction } from "i18next";

export function agyFamilyTierLabel(t: TFunction, name: string): string {
  switch (name) {
    case "agy_gemini_five_hour":
      return t("usage.agyFamily.tiers.geminiFiveHour");
    case "agy_gemini_weekly":
      return t("usage.agyFamily.tiers.geminiWeekly");
    case "agy_gemini_argon_weekly":
      return t("usage.agyFamily.tiers.geminiArgonWeekly");
    case "agy_third_party_five_hour":
      return t("usage.agyFamily.tiers.thirdPartyFiveHour");
    case "agy_third_party_weekly":
      return t("usage.agyFamily.tiers.thirdPartyWeekly");
    default:
      return name;
  }
}

export function formatCompactNumber(value: number, language?: string): string {
  return new Intl.NumberFormat(language, {
    notation: value >= 100_000 ? "compact" : "standard",
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatUsd(value: number): string {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value >= 1 ? 2 : 4,
    maximumFractionDigits: value >= 1 ? 2 : 4,
  }).format(value);
}

export function formatUnixDateTime(secs: number | null | undefined): string {
  if (!secs) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(secs * 1000));
}
