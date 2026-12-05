import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { POST as heartbeat } from "@/app/api/v1/kiosk/heartbeat/route";
import { POST as pair } from "@/app/api/v1/kiosk/pair/route";
import { POST as submitBatch } from "@/app/api/v1/kiosk/responses/batch/route";
import { POST as submit } from "@/app/api/v1/kiosk/responses/route";
import { GET as getSurvey } from "@/app/api/v1/kiosk/survey/route";
import * as devices from "@/modules/devices/service";
import type { KioskSurvey } from "@/modules/kiosk/service";
import { VERSION_GRACE_DAYS } from "@/modules/responses/service";
import * as surveys from "@/modules/surveys/service";
import { createTestDb } from "../helpers/db";
import { seedTenant, type Tenant } from "../helpers/fixtures";

// Response ingestion contract (CLAUDE.md section 6): BR-04 (linked to the version
// answered), BR-06 (no loss, no duplicates), BR-08/09 (free text and personal
// details), BR-18 (usage counted once, accepted only), BR-12 (heartbeat).

let db: PrismaClient;
let close: () => Promise<void>;
let T: Tenant;
let token: string;
let deviceId: string;
let survey: KioskSurvey["survey"];

const post = (path: string, body: unknown, auth: string | null = token) =>
  new NextRequest(`http://localhost/api/v1/kiosk/${path}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
  });

async function pairNewDevice(name: string, surveyId: string): Promise<{ token: string; deviceId: string }> {
  const { code } = await devices.createDevice(T.admin, { name, locationId: T.locationIds[0], surveyId });
  return (await (await pair(post("pair", { code }, null))).json()) as { token: string; deviceId: string };
}

async function kioskSurvey(deviceToken: string): Promise<KioskSurvey["survey"]> {
  const res = await getSurvey(new NextRequest("http://localhost/api/v1/kiosk/survey", { headers: { authorization: `Bearer ${deviceToken}` } }));
  return ((await res.json()) as KioskSurvey).survey;
}

const q = (type: string) => {
  const question = survey.questions.find((x) => x.type === type);
  if (!question) throw new Error(`no ${type} question`);
  return question;
};

// A complete, valid response for the main survey; override parts per test.
function valid(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    surveyVersionId: survey.versionId,
    occurredAt: new Date(Date.now() - 60_000).toISOString(),
    answers: [
      { questionId: q("SMILEY").id, value: 4 },
      { questionId: q("NPS").id, value: 9 },
      { questionId: q("SINGLE_CHOICE").id, value: [q("SINGLE_CHOICE").options[0]?.id] },
    ],
    ...overrides,
  };
}

const usage = async () =>
  (await db.usageCounter.findMany({ where: { organizationId: T.organizationId } })).reduce((n, c) => n + c.completedResponses, 0);

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  T = await seedTenant(db, "r");
  await db.organization.update({ where: { id: T.organizationId }, data: { freeTextEnabled: true } });
  const { id: surveyId } = await surveys.createSurvey(T.admin, { name: "Full survey" });
  await surveys.saveDraft(T.admin, {
    surveyId,
    questions: [
      { type: "SMILEY", text: "How was your visit?" },
      { type: "RATING", text: "Rate the waiting time", required: false },
      { type: "NPS", text: "Would you recommend us?" },
      { type: "SINGLE_CHOICE", text: "Which service?", options: ["Pharmacy", "Lab"] },
      { type: "MULTIPLE_CHOICE", text: "What went well?", required: false, options: ["Staff", "Speed", "Cleanliness"] },
      { type: "TEXT", text: "Anything else?", maxLength: 50 },
    ],
  });
  await surveys.publishSurvey(T.admin, { surveyId });
  ({ token, deviceId } = await pairNewDevice("Front desk", surveyId));
  survey = await kioskSurvey(token);
});

afterAll(async () => {
  await close();
});

describe("POST /api/v1/kiosk/responses", () => {
  it("creates a response linked to the version, location and device, and counts it once", async () => {
    const before = await usage();
    const body = valid();
    const res = await submit(post("responses", body));
    expect(res.status).toBe(201);
    const { result, responseId } = (await res.json()) as { result: string; responseId: string };
    expect(result).toBe("created");

    const stored = await db.response.findUniqueOrThrow({ where: { id: responseId }, include: { answers: true } });
    expect(stored).toMatchObject({
      organizationId: T.organizationId,
      surveyVersionId: survey.versionId,
      locationId: T.locationIds[0],
      deviceId,
      source: "KIOSK",
      status: "ACCEPTED",
      overQuota: false,
      occurredAt: new Date(body.occurredAt),
    });
    expect(stored.answers).toHaveLength(3);
    expect(stored.answers.find((a) => a.questionId === q("NPS").id)?.numberValue).toBe(9);
    expect(await usage()).toBe(before + 1);
  });

  it("the same idempotency key twice stores and counts one response; the repeat is a 200 duplicate", async () => {
    const before = await usage();
    const body = valid();
    const first = (await (await submit(post("responses", body))).json()) as { responseId: string };
    const again = await submit(post("responses", body));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ result: "duplicate", responseId: first.responseId });
    expect(await db.response.count({ where: { idempotencyKey: body.idempotencyKey } })).toBe(1);
    expect(await usage()).toBe(before + 1);
  });

  it("concurrent submissions with the same key create exactly one response", async () => {
    const body = valid();
    const results = await Promise.all([submit(post("responses", body)), submit(post("responses", body))]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await db.response.count({ where: { idempotencyKey: body.idempotencyKey } })).toBe(1);
  });

  it("invalid answers are a 422 with the standard error shape and store nothing", async () => {
    const otherQuestionOption = q("MULTIPLE_CHOICE").options[0]?.id;
    const cases = [
      valid({ answers: [{ questionId: q("SMILEY").id, value: 6 }] }), // out of range, and required ones missing
      valid({ answers: [...valid().answers.slice(0, 2), { questionId: q("SINGLE_CHOICE").id, value: [otherQuestionOption] }] }),
      valid({ answers: [...valid().answers, { questionId: randomUUID(), value: 3 }] }),
      valid({ answers: [...valid().answers, { questionId: q("SMILEY").id, value: 2 }] }), // answered twice
      valid({ answers: [...valid().answers, { questionId: q("TEXT").id, value: "x".repeat(51) }] }),
      valid({ answers: [...valid().answers.slice(0, 2), { questionId: q("SINGLE_CHOICE").id, value: q("SINGLE_CHOICE").options.map((o) => o.id) }] }),
      valid({ idempotencyKey: "not-a-uuid" }),
      valid({ answers: [] }),
    ];
    const before = await db.response.count();
    for (const body of cases) {
      const res = await submit(post("responses", body));
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: { code: "VALIDATION_FAILED", message: expect.any(String) } });
    }
    const notJson = await submit(post("responses", "{"));
    expect(notJson.status).toBe(422);
    expect(await db.response.count()).toBe(before);
  });

  it("free text with likely personal details is flagged; with free text off, text is not stored", async () => {
    const withPhone = valid({ answers: [...valid().answers, { questionId: q("TEXT").id, value: "Call me on 0712 345 678" }] });
    const { responseId } = (await (await submit(post("responses", withPhone))).json()) as { responseId: string };
    const answer = await db.answer.findFirstOrThrow({ where: { responseId, questionId: q("TEXT").id } });
    expect(answer).toMatchObject({ textValue: "Call me on 0712 345 678", piiFlag: true });

    await db.organization.update({ where: { id: T.organizationId }, data: { freeTextEnabled: false } });
    try {
      const offline = valid({ answers: [...valid().answers, { questionId: q("TEXT").id, value: "Queued before it was switched off" }] });
      const res = await submit(post("responses", offline));
      expect(res.status).toBe(201);
      const { responseId: id } = (await res.json()) as { responseId: string };
      expect(await db.answer.count({ where: { responseId: id, questionId: q("TEXT").id } })).toBe(0);
    } finally {
      await db.organization.update({ where: { id: T.organizationId }, data: { freeTextEnabled: true } });
    }
  });

  it("a device clock far in the future or past is replaced by the server time", async () => {
    for (const occurredAt of ["2099-01-01T00:00:00.000Z", "2001-01-01T00:00:00.000Z"]) {
      const { responseId } = (await (await submit(post("responses", valid({ occurredAt })))).json()) as { responseId: string };
      const stored = await db.response.findUniqueOrThrow({ where: { id: responseId } });
      expect(stored.occurredAt).toEqual(stored.receivedAt);
    }
  });

  it("rejects versions that are not this device's published survey", async () => {
    const { id: otherSurveyId } = await surveys.createSurvey(T.admin, { name: "Other" });
    const draft = await db.surveyVersion.findFirstOrThrow({ where: { surveyId: otherSurveyId } });
    const fixtureVersion = await db.surveyVersion.findFirstOrThrow({ where: { surveyId: T.surveyId } });
    for (const surveyVersionId of [draft.id, fixtureVersion.id, randomUUID()]) {
      const res = await submit(post("responses", valid({ surveyVersionId })));
      expect(res.status).toBe(422);
    }
  });

  it("missing or revoked device tokens get 401", async () => {
    expect((await submit(post("responses", valid(), null))).status).toBe(401);
    const other = await pairNewDevice("Short lived", survey.id);
    await devices.revokeDevice(T.admin, { deviceId: other.deviceId });
    const res = await submit(post("responses", valid(), other.token));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "DEVICE_UNAUTHORIZED" } });
  });
});

describe("POST /api/v1/kiosk/responses/batch", () => {
  it("returns one result per item; duplicates inside and across batches are counted once", async () => {
    const before = await usage();
    const a = valid();
    const b = valid();
    const bad = valid({ answers: [{ questionId: q("NPS").id, value: 11 }] });
    const batch = { responses: [a, a, bad, { nonsense: true }, b] };

    const res = await submitBatch(post("responses/batch", batch));
    expect(res.status).toBe(200);
    const { results } = (await res.json()) as { results: { index: number; idempotencyKey: string | null; result: string }[] };
    expect(results.map((r) => [r.index, r.idempotencyKey, r.result])).toEqual([
      [0, a.idempotencyKey, "created"],
      [1, a.idempotencyKey, "duplicate"],
      [2, bad.idempotencyKey, "rejected"],
      [3, null, "rejected"],
      [4, b.idempotencyKey, "created"],
    ]);
    expect(await usage()).toBe(before + 2);

    // The kiosk resends after a lost reply: nothing new is stored or counted.
    const resent = (await (await submitBatch(post("responses/batch", batch))).json()) as { results: { result: string }[] };
    expect(resent.results.map((r) => r.result)).toEqual(["duplicate", "duplicate", "rejected", "rejected", "duplicate"]);
    expect(await usage()).toBe(before + 2);
  });

  it("an empty, oversized or malformed batch is a 422", async () => {
    for (const body of [{ responses: [] }, { responses: Array.from({ length: 51 }, () => valid()) }, { responses: "x" }, "{"]) {
      expect((await submitBatch(post("responses/batch", body))).status).toBe(422);
    }
  });
});

describe("survey version grace period", () => {
  it(`accepts a replaced version for ${VERSION_GRACE_DAYS} days, then rejects it; saved keys stay duplicates`, async () => {
    const { id: surveyId } = await surveys.createSurvey(T.admin, { name: "Versioned" });
    await surveys.saveDraft(T.admin, { surveyId, questions: [{ type: "RATING", text: "v1 question" }] });
    await surveys.publishSurvey(T.admin, { surveyId });
    const kiosk = await pairNewDevice("Versioned kiosk", surveyId);
    const v1 = await kioskSurvey(kiosk.token);
    const v1Body = () => ({
      idempotencyKey: randomUUID(),
      surveyVersionId: v1.versionId,
      occurredAt: new Date().toISOString(),
      answers: [{ questionId: v1.questions[0]?.id, value: 3 }],
    });

    await surveys.saveDraft(T.admin, { surveyId, questions: [{ type: "RATING", text: "v2 question" }] });
    await surveys.publishSurvey(T.admin, { surveyId });
    const savedEarlier = v1Body();
    expect((await submit(post("responses", savedEarlier, kiosk.token))).status).toBe(201);

    const v2 = await db.surveyVersion.findFirstOrThrow({ where: { surveyId, number: 2 } });
    const pastGrace = new Date(Date.now() - (VERSION_GRACE_DAYS + 1) * 86_400_000);
    await db.surveyVersion.update({ where: { id: v2.id }, data: { publishedAt: pastGrace } });

    const late = await submit(post("responses", v1Body(), kiosk.token));
    expect(late.status).toBe(422);
    const retry = await submit(post("responses", savedEarlier, kiosk.token));
    expect(retry.status).toBe(200);
  });
});

describe("POST /api/v1/kiosk/heartbeat", () => {
  it("records last seen, queue depth and app version; the device shows as online", async () => {
    const res = await heartbeat(post("heartbeat", { queueDepth: 3, appVersion: "1.0.0" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ serverTime: expect.any(String) });
    const device = await db.device.findUniqueOrThrow({ where: { id: deviceId } });
    expect(device).toMatchObject({ queueDepth: 3, appVersion: "1.0.0" });
    expect(device.lastSeenAt).not.toBeNull();
    const listed = (await devices.listDevices(T.admin)).find((d) => d.id === deviceId);
    expect(listed?.health).toBe("online");
  });

  it("rejects an invalid heartbeat with 422 and an unpaired caller with 401", async () => {
    expect((await heartbeat(post("heartbeat", { queueDepth: -1 }))).status).toBe(422);
    expect((await heartbeat(post("heartbeat", { queueDepth: 0 }, null))).status).toBe(401);
  });
});
