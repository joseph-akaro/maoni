import type { PrismaClient } from "@/generated/prisma/client";
import type { Principal } from "@/lib/tenancy";

export type Tenant = { organizationId: string; admin: Principal; member: Principal; locationIds: string[] };

// Creates an organisation with two locations, an admin and a member assigned to the first location.
export async function seedTenant(db: PrismaClient, label: string): Promise<Tenant> {
  const org = await db.organization.create({ data: { clerkOrgId: `org_${label}`, name: `Org ${label}` } });
  const a = await db.location.create({ data: { organizationId: org.id, name: `${label} Main` } });
  const b = await db.location.create({ data: { organizationId: org.id, name: `${label} Branch` } });
  const adminUserId = `user_${label}_admin`;
  const memberUserId = `user_${label}_member`;
  await db.organizationMember.createMany({
    data: [
      { organizationId: org.id, clerkUserId: adminUserId, role: "ADMIN" },
      { organizationId: org.id, clerkUserId: memberUserId, role: "MEMBER" },
    ],
  });
  await db.memberLocation.create({ data: { organizationId: org.id, clerkUserId: memberUserId, locationId: a.id } });
  return {
    organizationId: org.id,
    locationIds: [a.id, b.id],
    admin: { userId: adminUserId, organizationId: org.id, role: "ADMIN", locationScope: { kind: "all" } },
    member: {
      userId: memberUserId,
      organizationId: org.id,
      role: "MEMBER",
      locationScope: { kind: "some", locationIds: [a.id] },
    },
  };
}
