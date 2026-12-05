import type { Plan } from "@/modules/organizations/types";

// The one place that decides what a plan gets for branding (CLAUDE.md section 9,
// BR-16, BR-17). Nothing else may branch on plan for branding.
export type PoweredBy = "full" | "small" | "none";

export const ENTITLEMENTS: Record<Plan, { customBranding: boolean; poweredBy: PoweredBy }> = {
  FREE_PILOT: { customBranding: false, poweredBy: "full" },
  STARTER: { customBranding: true, poweredBy: "small" },
  GROWTH: { customBranding: true, poweredBy: "none" },
  BUSINESS: { customBranding: true, poweredBy: "none" },
};
