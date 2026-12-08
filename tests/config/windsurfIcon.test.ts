import { describe, expect, it } from "vitest";

import { getIconUrl, hasIcon, isUrlIcon } from "@/icons/extracted";

describe("Windsurf icon", () => {
  it("resolves the extracted URL icon", () => {
    expect(hasIcon("windsurf")).toBe(true);
    expect(isUrlIcon("windsurf")).toBe(true);
    expect(getIconUrl("windsurf")).toBeTruthy();
  });
});
