import { getDb, type Db } from "@/lib/db";
import type { MemberRole, OrganizationRecord } from "./types";

const orgSelect = {
  id: true,
  clerkOrgId: true,
  name: true,
  plan: true,
  status: true,
  freeTextEnabled: true,
} as const;

// clerkOrgId lookups happen only at the authentication boundary and in the
// Clerk webhook. Everything else uses our organizationId.
export function findByClerkOrgId(clerkOrgId: string, db: Db = getDb()): Promise<OrganizationRecord | null> {
  return db.organization.findUnique({ where: { clerkOrgId }, select: orgSelect });
}

export function findById(organizationId: string, db: Db = getDb()): Promise<OrganizationRecord | null> {
  return db.organization.findUnique({ where: { id: organizationId }, select: orgSelect });
}

export async function upsertFromClerk(
  input: { clerkOrgId: string; name: string },
  db: Db = getDb(),
): Promise<{ organization: OrganizationRecord; created: boolean }> {
  const existing = await findByClerkOrgId(input.clerkOrgId, db);
  if (existing) {
    const organization = await db.organization.update({
      where: { id: existing.id },
      data: { name: input.name },
      select: orgSelect,
    });
    return { organization, created: false };
  }
  // The unique index on clerkOrgId guarantees one organisation even under a race.
  const organization = await db.organization.create({
    data: { clerkOrgId: input.clerkOrgId, name: input.name },
    select: orgSelect,
  });
  return { organization, created: true };
}

export function setStatus(
  organizationId: string,
  status: OrganizationRecord["status"],
  db: Db = getDb(),
): Promise<OrganizationRecord> {
  return db.organization.update({ where: { id: organizationId }, data: { status }, select: orgSelect });
}

export async function upsertMember(
  organizationId: string,
  input: { clerkUserId: string; role: MemberRole },
  db: Db = getDb(),
): Promise<void> {
  await db.organizationMember.upsert({
    where: { organizationId_clerkUserId: { organizationId, clerkUserId: input.clerkUserId } },
    create: { organizationId, clerkUserId: input.clerkUserId, role: input.role },
    update: { role: input.role },
  });
}

export async function removeMember(organizationId: string, clerkUserId: string, db: Db = getDb()): Promise<void> {
  await db.memberLocation.deleteMany({ where: { organizationId, clerkUserId } });
  await db.organizationMember.deleteMany({ where: { organizationId, clerkUserId } });
}

export function listMembers(
  organizationId: string,
  db: Db = getDb(),
): Promise<{ clerkUserId: string; role: MemberRole }[]> {
  return db.organizationMember.findMany({
    where: { organizationId },
    select: { clerkUserId: true, role: true },
    orderBy: { createdAt: "asc" },
  });
}
