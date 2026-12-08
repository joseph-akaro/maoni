import { getDb, type Db } from "@/lib/db";
import type { MemberRole, OrganizationRecord } from "./types";

const orgSelect = {
  id: true,
  clerkOrgId: true,
  name: true,
  plan: true,
  status: true,
  freeTextEnabled: true,
  minSampleSize: true,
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
  // INSERT ... ON CONFLICT DO NOTHING: when two webhooks for the same org arrive
  // together (Clerk sends organization.created and organizationMembership.created
  // back to back), the second insert waits on the unique index and then skips,
  // instead of failing with a unique violation.
  const inserted = await db.organization.createMany({
    data: [{ clerkOrgId: input.clerkOrgId, name: input.name }],
    skipDuplicates: true,
  });
  const created = inserted.count === 1;
  const organization = created
    ? await db.organization.findUniqueOrThrow({ where: { clerkOrgId: input.clerkOrgId }, select: orgSelect })
    : await db.organization.update({
        where: { clerkOrgId: input.clerkOrgId },
        data: { name: input.name },
        select: orgSelect,
      });
  return { organization, created };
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

export async function setFreeTextEnabled(organizationId: string, enabled: boolean, db: Db = getDb()): Promise<void> {
  await db.organization.updateMany({ where: { id: organizationId }, data: { freeTextEnabled: enabled } });
}

export async function setMinSampleSize(organizationId: string, minSampleSize: number, db: Db = getDb()): Promise<void> {
  await db.organization.updateMany({ where: { id: organizationId }, data: { minSampleSize } });
}
