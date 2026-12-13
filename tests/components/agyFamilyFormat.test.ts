import { describe, expect, it } from "vitest";
import {
  agyFamilyMemberColors,
  isAgyThirdPartyTier,
} from "@/components/usage/agyFamilyFormat";

describe("agyFamilyMemberColors", () => {
  it("gives every member a distinct color regardless of input order", () => {
    const ids = Array.from({ length: 20 }, (_, index) => `member-${index}`);
    const colors = agyFamilyMemberColors(ids);
    expect(new Set(colors.values()).size).toBe(ids.length);
    const reversed = agyFamilyMemberColors([...ids].reverse());
    for (const id of ids) expect(reversed.get(id)).toBe(colors.get(id));
  });

  it("does not collide for IDs that hashed to the same slot before", () => {
    const colors = agyFamilyMemberColors(["noot", "ethan", "chunzhi"]);
    expect(new Set(colors.values()).size).toBe(3);
  });
});

describe("isAgyThirdPartyTier", () => {
  it("recognizes all Claude/GPT tier spellings", () => {
    expect(isAgyThirdPartyTier("agy_third_party_weekly")).toBe(true);
    expect(isAgyThirdPartyTier("agy_claude_gpt_weekly")).toBe(true);
    expect(isAgyThirdPartyTier("agy_gemini_weekly")).toBe(false);
  });
});
