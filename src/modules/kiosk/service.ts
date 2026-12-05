import "server-only";
import {
  generateDeviceToken,
  hmac,
  hmacMatches,
  normalizePairingCode,
  PAIRING_CODE_LENGTH,
  sha256,
  tokenPrefixOf,
} from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { getResolvedBranding } from "@/modules/branding/service";
import type { ResolvedBranding } from "@/modules/branding/resolve";
import * as devices from "@/modules/devices/repository";
import type { DevicePrincipal } from "@/modules/devices/types";
import { getActiveOrganization } from "@/modules/organizations/service";
import { getLiveVersion } from "@/modules/surveys/service";
import type { QuestionType } from "@/modules/surveys/types";
import { heartbeatInputSchema, pairRequestSchema } from "./schemas";

// The kiosk side of the ingestion plane (CLAUDE.md section 6). Never uses Clerk:
// a device proves itself with the token it got from pairing, and everything it
// can see is scoped to that one device's organisation, location and survey.

const INVALID_CODE = "That code is wrong or has expired. Ask an admin for a new one.";

export async function pairDevice(input: unknown): Promise<{ token: string; deviceId: string }> {
  const parsed = pairRequestSchema.safeParse(input);
  const code = parsed.success ? normalizePairingCode(parsed.data.code) : "";
  // Same error for malformed, unknown, used and expired codes: nothing to probe.
  if (code.length !== PAIRING_CODE_LENGTH) throw new AppError("INVALID_PAIRING_CODE", INVALID_CODE);
  const { token, prefix } = generateDeviceToken();
  const claimed = await devices.claimPairingCode({
    pairingCodeHash: hmac(code),
    tokenPrefix: prefix,
    tokenHash: hmac(token),
    now: new Date(),
  });
  if (!claimed) throw new AppError("INVALID_PAIRING_CODE", INVALID_CODE);
  await getActiveOrganization(claimed.organizationId);
  return { token, deviceId: claimed.deviceId };
}

export async function authenticateDevice(authorization: string | null): Promise<DevicePrincipal> {
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1] ?? "";
  const prefix = tokenPrefixOf(token);
  const session = prefix ? await devices.findSessionByTokenPrefix(prefix) : null;
  if (
    !session ||
    session.revokedAt ||
    session.device.revokedAt ||
    !session.tokenHash ||
    !hmacMatches(token, session.tokenHash)
  ) {
    throw new AppError("DEVICE_UNAUTHORIZED", "This device is not paired. Pair it again with a new code.");
  }
  await getActiveOrganization(session.device.organizationId);
  return {
    deviceId: session.device.id,
    sessionId: session.id,
    organizationId: session.device.organizationId,
    locationId: session.device.locationId,
    surveyId: session.device.surveyId,
  };
}

export type KioskQuestion = {
  id: string;
  type: QuestionType;
  text: string;
  required: boolean;
  maxLength: number | null;
  options: { id: string; label: string }[];
};

export type KioskSurvey = {
  device: { id: string; name: string; locationName: string };
  survey: { id: string; name: string; versionId: string; versionNumber: number; questions: KioskQuestion[] };
  branding: ResolvedBranding;
};

// The survey a device shows, with branding resolved server-side. The ETag covers
// the whole payload, so a branding or plan change refreshes the kiosk too.
export async function getKioskSurvey(device: DevicePrincipal): Promise<{ body: KioskSurvey; etag: string }> {
  const organization = await getActiveOrganization(device.organizationId);
  const [live, deviceRow, branding] = await Promise.all([
    getLiveVersion(device.organizationId, device.surveyId),
    devices.findForKiosk(device.organizationId, device.deviceId),
    getResolvedBranding(organization),
  ]);
  if (!live) throw new AppError("SURVEY_NOT_AVAILABLE", "This device's survey is not published");
  if (!deviceRow) throw new AppError("DEVICE_UNAUTHORIZED", "This device is not paired");
  const body: KioskSurvey = {
    device: { id: deviceRow.id, name: deviceRow.name, locationName: deviceRow.location.name },
    survey: {
      id: live.survey.id,
      name: live.survey.name,
      versionId: live.version.id,
      versionNumber: live.version.number,
      questions: live.version.questions
        // Free text switched off after publishing: stop asking for it (BR-09).
        .filter((q) => q.type !== "TEXT" || organization.freeTextEnabled)
        .map((q) => ({
          id: q.id,
          type: q.type,
          text: q.text,
          required: q.required,
          maxLength: q.maxLength,
          options: q.options.map((o) => ({ id: o.id, label: o.label })),
        })),
    },
    branding,
  };
  return { body, etag: `"${sha256(JSON.stringify(body)).slice(0, 32)}"` };
}

// Last seen, unsynced queue size and app version, for the Devices page (BR-12).
// Infrequent by design: the kiosk sends one every few minutes and after submits.
export async function recordHeartbeat(device: DevicePrincipal, input: unknown, now = new Date()): Promise<{ serverTime: string }> {
  const { queueDepth, appVersion } = heartbeatInputSchema.parse(input);
  await devices.recordHeartbeat(device.organizationId, device.deviceId, { lastSeenAt: now, queueDepth, appVersion });
  return { serverTime: now.toISOString() };
}
