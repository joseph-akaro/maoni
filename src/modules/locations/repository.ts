import { getDb, type Db } from "@/lib/db";

export type LocationRecord = { id: string; name: string };

const select = { id: true, name: true } as const;

// Every function takes organizationId and filters by it (tenancy rule 3).

export function list(
  organizationId: string,
  scope: { locationIds?: readonly string[] } = {},
  db: Db = getDb(),
): Promise<LocationRecord[]> {
  return db.location.findMany({
    where: {
      organizationId,
      ...(scope.locationIds ? { id: { in: [...scope.locationIds] } } : {}),
    },
    select,
    orderBy: { name: "asc" },
  });
}

export function findById(organizationId: string, locationId: string, db: Db = getDb()): Promise<LocationRecord | null> {
  return db.location.findFirst({ where: { organizationId, id: locationId }, select });
}

export function create(organizationId: string, input: { name: string }, db: Db = getDb()): Promise<LocationRecord> {
  return db.location.create({ data: { organizationId, name: input.name }, select });
}

export async function rename(
  organizationId: string,
  locationId: string,
  name: string,
  db: Db = getDb(),
): Promise<LocationRecord | null> {
  const result = await db.location.updateMany({ where: { organizationId, id: locationId }, data: { name } });
  return result.count === 0 ? null : findById(organizationId, locationId, db);
}

export async function remove(organizationId: string, locationId: string, db: Db = getDb()): Promise<boolean> {
  const result = await db.location.deleteMany({ where: { organizationId, id: locationId } });
  return result.count > 0;
}

export async function listMemberLocationIds(
  organizationId: string,
  clerkUserId: string,
  db: Db = getDb(),
): Promise<string[]> {
  const rows = await db.memberLocation.findMany({
    where: { organizationId, clerkUserId },
    select: { locationId: true },
  });
  return rows.map((r) => r.locationId);
}

export async function assignMember(
  organizationId: string,
  input: { clerkUserId: string; locationId: string },
  db: Db = getDb(),
): Promise<void> {
  await db.memberLocation.upsert({
    where: {
      organizationId_clerkUserId_locationId: {
        organizationId,
        clerkUserId: input.clerkUserId,
        locationId: input.locationId,
      },
    },
    create: { organizationId, clerkUserId: input.clerkUserId, locationId: input.locationId },
    update: {},
  });
}

export function listAssignments(
  organizationId: string,
  db: Db = getDb(),
): Promise<{ clerkUserId: string; locationId: string }[]> {
  return db.memberLocation.findMany({ where: { organizationId }, select: { clerkUserId: true, locationId: true } });
}

export async function replaceMemberLocations(
  organizationId: string,
  clerkUserId: string,
  locationIds: readonly string[],
  db: Db = getDb(),
): Promise<void> {
  await db.memberLocation.deleteMany({ where: { organizationId, clerkUserId } });
  if (locationIds.length > 0) {
    await db.memberLocation.createMany({
      data: locationIds.map((locationId) => ({ organizationId, clerkUserId, locationId })),
    });
  }
}

// Collected data hangs off a location; deleting it would cascade into responses.
export async function hasCollectedData(organizationId: string, locationId: string, db: Db = getDb()): Promise<boolean> {
  const [devices, responses] = await Promise.all([
    db.device.count({ where: { organizationId, locationId } }),
    db.response.count({ where: { organizationId, locationId }, take: 1 }),
  ]);
  return devices + responses > 0;
}
