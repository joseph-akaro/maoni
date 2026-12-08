import "server-only";
import { AppError } from "@/lib/errors";
import { z } from "zod";
import { requireAdmin, type Principal } from "@/lib/tenancy";
import * as repo from "./repository";
import type { OrganizationRecord } from "./types";

// Maps a Clerk organisation to our tenant at the authentication boundary.
export async function resolveTenant(clerkOrgId: string): Promise<OrganizationRecord> {
  const organization = await repo.findByClerkOrgId(clerkOrgId);
  if (!organization) {
    // The Clerk webhook creates the organisation; it can lag a few seconds behind sign-up.
    throw new AppError("ORGANIZATION_NOT_READY", "Your organisation is still being set up. Try again in a moment.");
  }
  if (organization.status === "SUSPENDED") {
    throw new AppError("ORGANIZATION_SUSPENDED", "This organisation is suspended");
  }
  return organization;
}

export async function getCurrentOrganization(principal: Principal): Promise<OrganizationRecord> {
  const organization = await repo.findById(principal.organizationId);
  if (!organization) throw new AppError("NOT_FOUND", "Organisation not found");
  return organization;
}

export function listMembers(principal: Principal) {
  return repo.listMembers(principal.organizationId);
}

// Free text is off by default (BR-09). Turning it off later does not touch saved
// answers; it only stops new free-text questions from being added or published.
export async function setFreeTextEnabled(principal: Principal, input: unknown): Promise<void> {
  requireAdmin(principal);
  const { enabled } = z.object({ enabled: z.boolean() }).parse(input);
  await repo.setFreeTextEnabled(principal.organizationId, enabled);
}

// Below this many answers, figures and compared locations are flagged as small
// samples (BR-27, BR-34). Default 30.
export const MIN_SAMPLE_LIMITS = { min: 1, max: 1000 } as const;

export async function setMinSampleSize(principal: Principal, input: unknown): Promise<void> {
  requireAdmin(principal);
  const { minSampleSize } = z
    .object({ minSampleSize: z.coerce.number().int().min(MIN_SAMPLE_LIMITS.min).max(MIN_SAMPLE_LIMITS.max) })
    .parse(input);
  await repo.setMinSampleSize(principal.organizationId, minSampleSize);
}

// Ingestion plane: the organisation behind an authenticated device. A suspended
// tenant's devices stop working (BR-19).
export async function getActiveOrganization(organizationId: string): Promise<OrganizationRecord> {
  const organization = await repo.findById(organizationId);
  if (!organization) throw new AppError("DEVICE_UNAUTHORIZED", "Device is not paired");
  if (organization.status === "SUSPENDED") {
    throw new AppError("ORGANIZATION_SUSPENDED", "This organisation is suspended");
  }
  return organization;
}
