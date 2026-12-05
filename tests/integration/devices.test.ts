import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { POST as pair } from "@/app/api/v1/kiosk/pair/route";
import { GET as getSurvey } from "@/app/api/v1/kiosk/survey/route";
import { AppError } from "@/lib/errors";
import * as devices from "@/modules/devices/service";
import * as surveys from "@/modules/surveys/service";
import { createTestDb } from "../helpers/db";
import { seedTenant, type Tenant } from "../helpers/fixtures";

// BR-05 (pairing, revocation), NFR-02 (hashed tokens, single-use expiring
// codes), NFR-03 (kiosk never uses dashboard login) and the kiosk survey
// contract (CLAUDE.md section 6).

let db: PrismaClient;
let close: () => Promise<void>;
let T: Tenant;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  T = await seedTenant(db, "d");
});

afterAll(async () => {
  await close();
});

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

const pairRequest = (body: unknown) =>
  new NextRequest("http://localhost/api/v1/kiosk/pair", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });

const surveyRequest = (token: string, etag?: string) =>
  new NextRequest("http://localhost/api/v1/kiosk/survey", {
    headers: { authorization: `Bearer ${token}`, ...(etag ? { "if-none-match": etag } : {}) },
  });

async function newDevice(name = "Tablet", surveyId = T.surveyId) {
  return devices.createDevice(T.admin, { name, locationId: T.locationIds[0], surveyId });
}

async function pairWith(code: string): Promise<{ token: string; deviceId: string }> {
  const res = await pair(pairRequest({ code }));
  expect(res.status).toBe(201);
  return (await res.json()) as { token: string; deviceId: string };
}

describe("pairing", () => {
  it("a new device gets a 6-character code that is stored only as an HMAC", async () => {
    const { code, deviceId } = await newDevice();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    const session = await db.deviceSession.findFirstOrThrow({ where: { deviceId } });
    expect(session.pairingCodeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(session)).not.toContain(code);
  });

  it("exchanges the code once for a token stored only as an HMAC; typed in lower case with dashes", async () => {
    const { code, deviceId } = await newDevice();
    const typed = `${code.slice(0, 3)}-${code.slice(3)}`.toLowerCase();
    const result = await pairWith(typed);
    expect(result.deviceId).toBe(deviceId);
    const session = await db.deviceSession.findFirstOrThrow({ where: { deviceId } });
    expect(session).toMatchObject({ pairingCodeHash: null, tokenPrefix: result.token.slice(0, 12) });
    expect(session.tokenHash).not.toContain(result.token.split(".")[1]);

    const again = await pair(pairRequest({ code }));
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ error: { code: "INVALID_PAIRING_CODE", message: expect.any(String) } });
  });

  it("rejects expired codes, unknown codes and codes for revoked devices, all with the same error", async () => {
    const expired = await newDevice();
    await db.deviceSession.updateMany({ where: { deviceId: expired.deviceId }, data: { pairingExpiresAt: new Date(Date.now() - 1000) } });
    const revoked = await newDevice();
    await devices.revokeDevice(T.admin, { deviceId: revoked.deviceId });
    for (const code of [expired.code, revoked.code, "ZZZZZZ", "abc"]) {
      const res = await pair(pairRequest({ code }));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("INVALID_PAIRING_CODE");
    }
  });

  it("two tablets entering the same code at once: exactly one gets a token", async () => {
    const { code } = await newDevice();
    const results = await Promise.all([pair(pairRequest({ code })), pair(pairRequest({ code }))]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
  });

  it("rejects a body that is not JSON with the standard 422 shape", async () => {
    const res = await pair(pairRequest("not json"));
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("VALIDATION_FAILED");
  });
});

describe("GET /api/v1/kiosk/survey", () => {
  it("returns the published survey with resolved branding, and 304 for an unchanged ETag", async () => {
    const { token } = await pairWith((await newDevice("Front desk")).code);
    const res = await getSurvey(surveyRequest(token));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      device: { name: string; locationName: string };
      survey: { id: string; versionNumber: number; questions: { type: string }[] };
      branding: { source: string; poweredBy: string };
    };
    expect(body.device).toMatchObject({ name: "Front desk", locationName: "d Main" });
    expect(body.survey).toMatchObject({ id: T.surveyId, versionNumber: 1, questions: [{ type: "SMILEY" }] });
    expect(body.branding).toMatchObject({ source: "platform", poweredBy: "full" });

    const etag = res.headers.get("etag") ?? "";
    expect(etag).toMatch(/^".+"$/);
    const cached = await getSurvey(surveyRequest(token, etag));
    expect(cached.status).toBe(304);
    expect(await cached.text()).toBe("");
  });

  it("a plan change alters branding and therefore the ETag", async () => {
    const { token } = await pairWith((await newDevice()).code);
    const before = (await getSurvey(surveyRequest(token))).headers.get("etag");
    await db.organization.update({ where: { id: T.organizationId }, data: { plan: "GROWTH" } });
    await db.branding.create({ data: { organizationId: T.organizationId, primaryColor: "#0F766E" } });
    try {
      const res = await getSurvey(surveyRequest(token));
      expect(res.headers.get("etag")).not.toBe(before);
      expect(((await res.json()) as { branding: { primaryColor: string; poweredBy: string } }).branding).toMatchObject({
        primaryColor: "#0F766E",
        poweredBy: "none",
      });
    } finally {
      await db.branding.deleteMany({ where: { organizationId: T.organizationId } });
      await db.organization.update({ where: { id: T.organizationId }, data: { plan: "FREE_PILOT" } });
    }
  });

  it("a newly published version is served; free-text questions are hidden while free text is off", async () => {
    const { id: surveyId } = await surveys.createSurvey(T.admin, { name: "With text" });
    await db.organization.update({ where: { id: T.organizationId }, data: { freeTextEnabled: true } });
    await surveys.saveDraft(T.admin, {
      surveyId,
      questions: [{ type: "NPS", text: "Recommend?" }, { type: "TEXT", text: "Anything else?" }],
    });
    await surveys.publishSurvey(T.admin, { surveyId });
    const { token } = await pairWith((await newDevice("Text kiosk", surveyId)).code);

    const on = (await (await getSurvey(surveyRequest(token))).json()) as { survey: { questions: { type: string }[] } };
    expect(on.survey.questions.map((q) => q.type)).toEqual(["NPS", "TEXT"]);

    await db.organization.update({ where: { id: T.organizationId }, data: { freeTextEnabled: false } });
    const off = (await (await getSurvey(surveyRequest(token))).json()) as { survey: { questions: { type: string }[] } };
    expect(off.survey.questions.map((q) => q.type)).toEqual(["NPS"]);
  });

  it("an unpublished or archived survey is not available", async () => {
    const { id: surveyId } = await surveys.createSurvey(T.admin, { name: "Never published" });
    const { token } = await pairWith((await newDevice("Draft kiosk", surveyId)).code);
    const res = await getSurvey(surveyRequest(token));
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("SURVEY_NOT_AVAILABLE");

    await surveys.saveDraft(T.admin, { surveyId, questions: [{ type: "SMILEY", text: "Q" }] });
    await surveys.publishSurvey(T.admin, { surveyId });
    expect((await getSurvey(surveyRequest(token))).status).toBe(200);
    await surveys.archiveSurvey(T.admin, { surveyId });
    expect((await getSurvey(surveyRequest(token))).status).toBe(404);
  });

  it("missing, malformed and forged tokens are rejected with 401", async () => {
    const { token } = await pairWith((await newDevice()).code);
    const forged = `${token.slice(0, 13)}${"A".repeat(43)}`;
    for (const header of [null, "Bearer", "Bearer nope", `Bearer ${forged}`, token]) {
      const req = new NextRequest("http://localhost/api/v1/kiosk/survey", { headers: header ? { authorization: header } : {} });
      const res = await getSurvey(req);
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("DEVICE_UNAUTHORIZED");
    }
  });

  it("revoking a device stops its token at once, and the revocation is audited", async () => {
    const { code, deviceId } = await newDevice("To revoke");
    const { token } = await pairWith(code);
    expect((await getSurvey(surveyRequest(token))).status).toBe(200);
    await devices.revokeDevice(T.admin, { deviceId });
    expect((await getSurvey(surveyRequest(token))).status).toBe(401);
    expect(await db.auditLog.count({ where: { action: "device.revoked", targetId: deviceId } })).toBe(1);
    await expectAppError(devices.newPairingCode(T.admin, { deviceId }), "CONFLICT");
  });

  it("re-pairing a device invalidates its previous token", async () => {
    const first = await newDevice("Replaced tablet");
    const { token: oldToken } = await pairWith(first.code);
    const second = await devices.newPairingCode(T.admin, { deviceId: first.deviceId });
    const { token: newToken } = await pairWith(second.code);
    expect((await getSurvey(surveyRequest(oldToken))).status).toBe(401);
    expect((await getSurvey(surveyRequest(newToken))).status).toBe(200);
  });

  it("a suspended organisation's devices stop working", async () => {
    const { token } = await pairWith((await newDevice()).code);
    await db.organization.update({ where: { id: T.organizationId }, data: { status: "SUSPENDED" } });
    try {
      expect((await getSurvey(surveyRequest(token))).status).toBe(403);
    } finally {
      await db.organization.update({ where: { id: T.organizationId }, data: { status: "ACTIVE" } });
    }
  });
});

describe("device management", () => {
  it("lists devices with their health", async () => {
    const { deviceId } = await newDevice("Health check");
    const now = new Date();
    const health = () => devices.listDevices(T.admin, now).then((list) => list.find((d) => d.id === deviceId)?.health);
    expect(await health()).toBe("awaiting_pairing");
    await db.device.update({ where: { id: deviceId }, data: {} });
    const session = await db.deviceSession.findFirstOrThrow({ where: { deviceId } });
    await db.deviceSession.update({ where: { id: session.id }, data: { pairedAt: now, pairingCodeHash: null } });
    expect(await health()).toBe("never_seen");
    await db.device.update({ where: { id: deviceId }, data: { lastSeenAt: new Date(now.getTime() - 5 * 60_000) } });
    expect(await health()).toBe("online");
    await db.device.update({ where: { id: deviceId }, data: { lastSeenAt: new Date(now.getTime() - 60 * 60_000) } });
    expect(await health()).toBe("silent");
  });

  it("members cannot list, add, re-pair or revoke devices", async () => {
    const { deviceId } = await newDevice();
    await expectAppError(devices.listDevices(T.member), "FORBIDDEN");
    await expectAppError(
      devices.createDevice(T.member, { name: "X", locationId: T.locationIds[0], surveyId: T.surveyId }),
      "FORBIDDEN",
    );
    await expectAppError(devices.newPairingCode(T.member, { deviceId }), "FORBIDDEN");
    await expectAppError(devices.revokeDevice(T.member, { deviceId }), "FORBIDDEN");
  });
});
