import { getDb, type Db } from "@/lib/db";
import type { DeviceStatus, DeviceSummary } from "./types";

// Dashboard functions take organizationId and filter by it (tenancy rule 3).
// Two lookups are deliberately not org-scoped, because they ARE the device
// authentication boundary: by pairing-code HMAC and by token prefix.

export async function list(organizationId: string, db: Db = getDb()): Promise<DeviceSummary[]> {
  const rows = await db.device.findMany({
    where: { organizationId },
    orderBy: [{ revokedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }],
    select: {
      id: true,
      name: true,
      lastSeenAt: true,
      queueDepth: true,
      appVersion: true,
      revokedAt: true,
      createdAt: true,
      location: { select: { id: true, name: true } },
      survey: { select: { id: true, name: true } },
      sessions: {
        where: { revokedAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { pairedAt: true, pairingExpiresAt: true },
      },
    },
  });
  return rows.map(({ sessions, revokedAt, ...device }) => {
    const session = sessions[0];
    const status: DeviceStatus = revokedAt ? "revoked" : session?.pairedAt ? "paired" : "awaiting_pairing";
    return {
      ...device,
      status,
      pairingExpiresAt: status === "awaiting_pairing" && session ? session.pairingExpiresAt : null,
    };
  });
}

export function findById(organizationId: string, deviceId: string, db: Db = getDb()) {
  return db.device.findFirst({
    where: { organizationId, id: deviceId },
    select: { id: true, name: true, revokedAt: true },
  });
}

export function create(
  organizationId: string,
  input: { name: string; locationId: string; surveyId: string },
  db: Db = getDb(),
) {
  return db.device.create({ data: { organizationId, ...input }, select: { id: true, name: true } });
}

// Returns false if the code hash collides with an existing one; the caller picks a new code.
export async function createPairingSession(
  organizationId: string,
  input: { deviceId: string; pairingCodeHash: string; pairingExpiresAt: Date },
  db: Db = getDb(),
): Promise<boolean> {
  const result = await db.deviceSession.createMany({ data: [{ organizationId, ...input }], skipDuplicates: true });
  return result.count === 1;
}

export async function revokeSessions(organizationId: string, deviceId: string, at: Date, db: Db = getDb()) {
  await db.deviceSession.updateMany({
    where: { organizationId, deviceId, revokedAt: null },
    data: { revokedAt: at, pairingCodeHash: null },
  });
}

export async function markRevoked(organizationId: string, deviceId: string, at: Date, db: Db = getDb()) {
  const result = await db.device.updateMany({ where: { organizationId, id: deviceId, revokedAt: null }, data: { revokedAt: at } });
  return result.count === 1;
}

// Authentication boundary: single-use exchange of a pairing code for a token.
// The conditional update makes the claim atomic: two tablets typing the same
// code at once cannot both succeed.
export async function claimPairingCode(
  input: { pairingCodeHash: string; tokenPrefix: string; tokenHash: string; now: Date },
  db: Db = getDb(),
): Promise<{ organizationId: string; deviceId: string } | null> {
  const session = await db.deviceSession.findUnique({
    where: { pairingCodeHash: input.pairingCodeHash },
    select: { id: true, organizationId: true, deviceId: true, device: { select: { revokedAt: true } } },
  });
  if (!session || session.device.revokedAt) return null;
  const claimed = await db.deviceSession.updateMany({
    where: { id: session.id, pairedAt: null, revokedAt: null, pairingExpiresAt: { gt: input.now } },
    data: { pairedAt: input.now, pairingCodeHash: null, tokenPrefix: input.tokenPrefix, tokenHash: input.tokenHash },
  });
  return claimed.count === 1 ? { organizationId: session.organizationId, deviceId: session.deviceId } : null;
}

// Authentication boundary: token prefix lookup for every kiosk request.
export function findSessionByTokenPrefix(tokenPrefix: string, db: Db = getDb()) {
  return db.deviceSession.findUnique({
    where: { tokenPrefix },
    select: {
      id: true,
      tokenHash: true,
      revokedAt: true,
      device: {
        select: { id: true, organizationId: true, locationId: true, surveyId: true, name: true, revokedAt: true },
      },
    },
  });
}

export function findForKiosk(organizationId: string, deviceId: string, db: Db = getDb()) {
  return db.device.findFirst({
    where: { organizationId, id: deviceId },
    select: { id: true, name: true, location: { select: { name: true } } },
  });
}

export async function recordHeartbeat(
  organizationId: string,
  deviceId: string,
  input: { lastSeenAt: Date; queueDepth: number; appVersion?: string },
  db: Db = getDb(),
) {
  await db.device.updateMany({ where: { organizationId, id: deviceId, revokedAt: null }, data: input });
}
