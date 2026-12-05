import { BRAND } from "@/lib/brand";
import type { Plan } from "@/modules/organizations/types";
import { ENTITLEMENTS, type PoweredBy } from "./entitlements";

// resolveBranding: the final theme the kiosk (and later public links and alert
// emails) receive. Pure, so every plan and downgrade case is unit-tested.

export type SavedBranding = {
  displayName: string | null;
  primaryColor: string | null;
  logoKey: string | null;
  thankYouText: string | null;
  disabledByOperator: boolean;
};

export type ResolvedBranding = {
  source: "platform" | "customer";
  displayName: string;
  primaryColor: string;
  textOnPrimary: string;
  logoUrl: string | null;
  thankYouText: string;
  poweredBy: PoweredBy;
  platform: { name: string; wordmark: string; primaryColor: string };
};

export const DEFAULT_THANK_YOU = "Thank you for your feedback!";

export function resolveBranding(
  organization: { name: string; plan: Plan },
  saved: SavedBranding | null,
): ResolvedBranding {
  const entitlement = ENTITLEMENTS[organization.plan];
  // Downgrade or operator block: platform theme at once; saved branding is kept, just not used.
  const useCustomer = entitlement.customBranding && saved !== null && !saved.disabledByOperator;
  const customColor = useCustomer && saved.primaryColor && isHexColor(saved.primaryColor) ? saved.primaryColor : null;
  const primaryColor = customColor ?? BRAND.primary;
  return {
    source: useCustomer ? "customer" : "platform",
    displayName: (useCustomer && saved.displayName) || organization.name,
    primaryColor,
    textOnPrimary: readableTextOn(primaryColor),
    // Logo upload (with type checks and re-encoding) is not built yet, so no URL is served.
    logoUrl: null,
    thankYouText: (useCustomer && saved.thankYouText) || DEFAULT_THANK_YOU,
    poweredBy: entitlement.poweredBy,
    platform: { name: BRAND.name, wordmark: BRAND.wordmark, primaryColor: BRAND.primary },
  };
}

export function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

// WCAG 2 relative luminance and contrast ratio.
function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// White, then brand ink, then pure black: the first with at least 4.5:1. One of
// white or black always reaches 4.5:1 on any colour, so the fallback is safe.
export function readableTextOn(background: string): string {
  for (const candidate of ["#FFFFFF", BRAND.ink, "#000000"]) {
    if (contrastRatio(candidate, background) >= 4.5) return candidate;
  }
  return contrastRatio("#FFFFFF", background) >= contrastRatio("#000000", background) ? "#FFFFFF" : "#000000";
}
