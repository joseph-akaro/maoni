import "server-only";
import { generatePairingCode, hmac } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { requireAdmin, type Principal } from "@/lib/tenancy";
import { transaction, type TxHandle } from "@/lib/transaction";
import { AUDIT_ACTIONS, record } from "@/modules/audit/service";
import { getLocation } from "@/modules/locations/service";
import { getSurvey } from "@/modules/surveys/service";
import * as repo from "./repository";
import { createDeviceSchema, deviceIdSchema, PAIRING_CODE_TTL_MINUTES } from "./schemas";
import type { DeviceHealth, DeviceSummary } from "./types";

// Kiosk devices (BR-05, BR-12, NFR-02). Admins create a device for a location
// and survey, read a short pairing code off the dashboard and type it on the
// tablet. The code is shown once and stored only as an HMAC.

export type PairingCode = { deviceId: string; code: string; expiresAt: Date };

// A paired device that hasn't checked in for this long is shown as silent.
export const SILENT_AFTER_MINUTES = 30;

export async function listDevices(principal: Principal, now: Date = new Date()) {
  requireAdmin(principal);
  const devices = await repo.list(principal.organizationId);
  return devices.map((device) => ({ ...device, health: healthOf(device, now) }));
}

export function healthOf(device: DeviceSummary, now: Date): DeviceHealth {
  if (device.status === "revoked") return "revoked";
  if (device.status === "awaiting_pairing") {
    return device.pairingExpiresAt && device.pairingExpiresAt <= now ? "code_expired" : "awaiting_pairing";
  }
  if (!device.lastSeenAt) return "never_seen";
  return now.getTime() - device.lastSeenAt.getTime() > SILENT_AFTER_MINUTES * 60_000 ? "silent" : "online";
}

export async function createDevice(principal: Principal, input: unknown): Promise<PairingCode> {
  requireAdmin(principal);
  const { name, locationId, surveyId } = createDeviceSchema.parse(input);
  // Both lookups are tenant-scoped and throw NOT_FOUND for other organisations' ids.
  await getLocation(principal, { locationId });
  const survey = await getSurvey(principal, { surveyId });
  if (survey.status === "ARCHIVED") throw new AppError("CONFLICT", "Archived surveys can't be shown on devices");
  return transaction(async (tx) => {
    const device = await repo.create(principal.organizationId, { name, locationId, surveyId }, tx);
    return issuePairingCode(principal.organizationId, device.id, tx);
  });
}

// For a replaced or reset tablet. Any earlier token for this device stops working.
export async function newPairingCode(principal: Principal, input: unknown): Promise<PairingCode> {
  requireAdmin(principal);
  const { deviceId } = deviceIdSchema.parse(input);
  const orgId = principal.organizationId;
  return transaction(async (tx) => {
    const device = await repo.findById(orgId, deviceId, tx);
    if (!device) throw new AppError("NOT_FOUND", "Device not found");
    if (device.revokedAt) throw new AppError("CONFLICT", "This device was revoked. Add a new device instead.");
    await repo.revokeSessions(orgId, deviceId, new Date(), tx);
    return issuePairingCode(orgId, deviceId, tx);
  });
}

export async function revokeDevice(principal: Principal, input: unknown): Promise<void> {
  requireAdmin(principal);
  const { deviceId } = deviceIdSchema.parse(input);
  const orgId = principal.organizationId;
  await transaction(async (tx) => {
    const device = await repo.findById(orgId, deviceId, tx);
    if (!device) throw new AppError("NOT_FOUND", "Device not found");
    const now = new Date();
    await repo.revokeSessions(orgId, deviceId, now, tx);
    if (await repo.markRevoked(orgId, deviceId, now, tx)) {
      await record(
        {
          organizationId: orgId,
          actorType: "user",
          actorId: principal.userId,
          action: AUDIT_ACTIONS.DEVICE_REVOKED,
          targetType: "device",
          targetId: deviceId,
          metadata: { name: device.name },
        },
        tx,
      );
    }
  });
}

async function issuePairingCode(organizationId: string, deviceId: string, tx: TxHandle): Promise<PairingCode> {
  const expiresAt = new Date(Date.now() + PAIRING_CODE_TTL_MINUTES * 60_000);
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generatePairingCode();
    if (await repo.createPairingSession(organizationId, { deviceId, pairingCodeHash: hmac(code), pairingExpiresAt: expiresAt }, tx)) {
      return { deviceId, code, expiresAt };
    }
  }
  throw new AppError("INTERNAL", "Could not create a pairing code");
}
