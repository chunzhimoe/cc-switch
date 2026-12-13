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

const MEMBER_COLORS = [
  "#4f6bed",
  "#16a34a",
  "#ea580c",
  "#db2777",
  "#0891b2",
  "#9333ea",
  "#ca8a04",
  "#dc2626",
  "#0d9488",
  "#7c3aed",
  "#65a30d",
  "#c026d3",
];

/**
 * One distinct, stable color per member: sorted IDs take palette slots in order, and members past
 * the palette get golden-angle hues, so two people never share a color in the same view.
 */
export function agyFamilyMemberColors(
  memberIds: Iterable<string>,
): Map<string, string> {
  const ids = Array.from(new Set(memberIds)).sort();
  const colors = new Map<string, string>();
  ids.forEach((id, index) => {
    colors.set(
      id,
      index < MEMBER_COLORS.length
        ? MEMBER_COLORS[index]
        : `hsl(${Math.round((index * 137.508) % 360)}, 62%, 48%)`,
    );
  });
  return colors;
}

export function isAgyThirdPartyTier(tierName: string): boolean {
  return /third_party|claude|gpt/.test(tierName);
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
