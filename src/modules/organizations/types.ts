import type { Plan, OrganizationStatus, MemberRole } from "@/generated/prisma/enums";

export type { Plan, OrganizationStatus, MemberRole };

export type OrganizationRecord = {
  id: string;
  clerkOrgId: string;
  name: string;
  plan: Plan;
  status: OrganizationStatus;
  freeTextEnabled: boolean;
  minSampleSize: number;
};
