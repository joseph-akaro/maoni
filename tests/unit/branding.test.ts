import { describe, expect, it } from "vitest";
import { BRAND } from "@/lib/brand";
import { contrastRatio, readableTextOn, resolveBranding, type SavedBranding } from "@/modules/branding/resolve";

// BR-16, BR-17, NFR-07 and the entitlements map (CLAUDE.md section 9).

const saved: SavedBranding = {
  displayName: "Acme Clinics",
  primaryColor: "#0F766E",
  logoKey: null,
  thankYouText: "Asante!",
  disabledByOperator: false,
};
const org = (plan: "FREE_PILOT" | "STARTER" | "GROWTH" | "BUSINESS") => ({ name: "Acme Org", plan });

describe("resolveBranding", () => {
  it("free pilot always shows the platform theme with the full footer, even with saved branding", () => {
    expect(resolveBranding(org("FREE_PILOT"), saved)).toMatchObject({
      source: "platform",
      displayName: "Acme Org",
      primaryColor: BRAND.primary,
      thankYouText: "Thank you for your feedback!",
      poweredBy: "full",
    });
  });

  it("starter shows the customer's branding with the small footer", () => {
    expect(resolveBranding(org("STARTER"), saved)).toMatchObject({
      source: "customer",
      displayName: "Acme Clinics",
      primaryColor: "#0F766E",
      thankYouText: "Asante!",
      poweredBy: "small",
    });
  });

  it("growth and business show the customer's branding with no footer", () => {
    for (const plan of ["GROWTH", "BUSINESS"] as const) {
      expect(resolveBranding(org(plan), saved)).toMatchObject({ source: "customer", poweredBy: "none" });
    }
  });

  it("a downgrade switches to the platform theme at once; the saved branding itself is untouched", () => {
    const before = structuredClone(saved);
    expect(resolveBranding(org("GROWTH"), saved).source).toBe("customer");
    expect(resolveBranding(org("FREE_PILOT"), saved).source).toBe("platform");
    expect(saved).toEqual(before);
  });

  it("an operator can disable a paying tenant's branding", () => {
    expect(resolveBranding(org("BUSINESS"), { ...saved, disabledByOperator: true })).toMatchObject({
      source: "platform",
      primaryColor: BRAND.primary,
      poweredBy: "none",
    });
  });

  it("paid plan with nothing saved, or a malformed colour, falls back field by field", () => {
    expect(resolveBranding(org("STARTER"), null)).toMatchObject({ displayName: "Acme Org", primaryColor: BRAND.primary });
    expect(resolveBranding(org("STARTER"), { ...saved, primaryColor: "red" }).primaryColor).toBe(BRAND.primary);
  });

  it("no logo URL is served until logo upload exists", () => {
    expect(resolveBranding(org("BUSINESS"), { ...saved, logoKey: "abc" }).logoUrl).toBeNull();
  });
});

describe("text colour on brand colours (WCAG AA, 4.5:1)", () => {
  it("matches the BRD figure for the platform colour: white on #C2410C is about 5.2:1", () => {
    expect(readableTextOn(BRAND.primary)).toBe("#FFFFFF");
    expect(contrastRatio("#FFFFFF", BRAND.primary)).toBeCloseTo(5.18, 1);
  });

  it("picks dark text on light colours", () => {
    expect(readableTextOn("#FFE8DC")).toBe(BRAND.ink);
    expect(readableTextOn("#FACC15")).toBe(BRAND.ink);
  });

  it("always reaches at least 4.5:1, including mid-tones where neither white nor ink does", () => {
    for (let r = 0; r < 256; r += 17) {
      for (let g = 0; g < 256; g += 17) {
        for (let b = 0; b < 256; b += 17) {
          const color = `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
          expect(contrastRatio(readableTextOn(color), color)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
