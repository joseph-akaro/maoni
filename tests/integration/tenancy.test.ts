import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import type { Principal } from "@/lib/tenancy";
import * as analytics from "@/modules/analytics/service";
import * as comparison from "@/modules/analytics/comparison";
import * as comments from "@/modules/analytics/comments";
import * as csvExport from "@/modules/analytics/export";
import * as times from "@/modules/analytics/times";
import * as audit from "@/modules/audit/service";
import type { DevicePrincipal } from "@/modules/devices/types";
import * as devices from "@/modules/devices/service";
import * as kiosk from "@/modules/kiosk/service";
import * as locations from "@/modules/locations/service";
import * as organizations from "@/modules/organizations/service";
import * as review from "@/modules/responses/review";
import * as responses from "@/modules/responses/service";
import * as surveys from "@/modules/surveys/service";
import { createTestDb } from "../helpers/db";
import { seedTenant, type Tenant } from "../helpers/fixtures";

// Tenancy matrix (NFR-01, CLAUDE.md section 12): for every service operation,
// organisation A must not read, change or delete organisation B's data.
// Each later phase adds its services and endpoints to CROSS_TENANT_CASES.

let db: PrismaClient;
let close: () => Promise<void>;
let A: Tenant;
let B: Tenant;
let bDeviceId: string;
// A paired kiosk of organisation A, for the ingestion-plane cases.
let aDevice: DevicePrincipal;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  A = await seedTenant(db, "a");
  B = await seedTenant(db, "b");
  bDeviceId = (
    await devices.createDevice(B.admin, { name: "B tablet", locationId: B.locationIds[0], surveyId: B.surveyId })
  ).deviceId;
  const { code } = await devices.createDevice(A.admin, { name: "A tablet", locationId: A.locationIds[0], surveyId: A.surveyId });
  const { token } = await kiosk.pairDevice({ code });
  aDevice = await kiosk.authenticateDevice(`Bearer ${token}`);
});

// Gives B a response dated today with a flagged written answer (on its smiley
// question; the shape is enough for these reads). Returns the response and answer ids.
async function seedVictimText(victim: Tenant, status: "ACCEPTED" | "SUSPECT") {
  const question = await db.question.findFirstOrThrow({ where: { organizationId: victim.organizationId } });
  const response = await db.response.create({
    data: {
      organizationId: victim.organizationId,
      surveyId: victim.surveyId,
      surveyVersionId: question.versionId,
      locationId: victim.locationIds[0] ?? "",
      source: "KIOSK",
      status,
      idempotencyKey: randomUUID(),
      occurredAt: new Date(),
      answers: {
        create: { organizationId: victim.organizationId, questionId: question.id, textValue: "B secret 0712 345 678", piiFlag: true },
      },
    },
    include: { answers: true },
  });
  return { responseId: response.id, answerId: response.answers[0]?.id ?? "" };
}

// Gives B one accepted, scored response dated today, so results have something to leak.
async function seedVictimResponse(victim: Tenant) {
  const question = await db.question.findFirstOrThrow({ where: { organizationId: victim.organizationId } });
  await db.response.create({
    data: {
      organizationId: victim.organizationId,
      surveyId: victim.surveyId,
      surveyVersionId: question.versionId,
      locationId: victim.locationIds[0] ?? "",
      source: "KIOSK",
      idempotencyKey: randomUUID(),
      occurredAt: new Date(),
      answers: { create: { organizationId: victim.organizationId, questionId: question.id, numberValue: 5 } },
    },
  });
}

const noResults = (result: unknown) => {
  const r = result as analytics.Results;
  expect(r.counts.accepted).toBe(0);
  expect(r.csat.n).toBe(0);
  expect(r.questions).toEqual([]);
};

// A response from A's kiosk that is valid except for the version and question it names.
async function responseAgainst(organizationId: string, idempotencyKey = randomUUID()) {
  const question = await db.question.findFirstOrThrow({ where: { organizationId } });
  return {
    idempotencyKey,
    surveyVersionId: question.versionId,
    occurredAt: new Date().toISOString(),
    answers: [{ questionId: question.id, value: 4 }],
  };
}

afterAll(async () => {
  await close();
});

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

type CrossTenantCase = {
  name: string;
  // Runs as A's admin against B's resource ids; must fail or return nothing of B's.
  attack: (attacker: Principal, victim: Tenant) => Promise<unknown>;
  expect: { error: AppError["code"] } | { check: (result: unknown, victim: Tenant) => void };
};

const CROSS_TENANT_CASES: CrossTenantCase[] = [
  {
    name: "locations.listLocations returns none of B's locations",
    attack: (p) => locations.listLocations(p),
    expect: {
      check: (result, victim) => {
        const ids = (result as { id: string }[]).map((l) => l.id);
        for (const id of victim.locationIds) expect(ids).not.toContain(id);
      },
    },
  },
  {
    name: "locations.getLocation cannot read B's location",
    attack: (p, v) => locations.getLocation(p, { locationId: v.locationIds[0] }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "locations.renameLocation cannot change B's location",
    attack: (p, v) => locations.renameLocation(p, { locationId: v.locationIds[0], name: "pwned" }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "locations.deleteLocation cannot delete B's location",
    attack: (p, v) => locations.deleteLocation(p, { locationId: v.locationIds[1] }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "organizations.getCurrentOrganization returns only A",
    attack: (p) => organizations.getCurrentOrganization(p),
    expect: { check: (result, victim) => expect((result as { id: string }).id).not.toBe(victim.organizationId) },
  },
  {
    name: "organizations.listMembers returns none of B's members",
    attack: (p) => organizations.listMembers(p),
    expect: {
      check: (result, victim) => {
        const ids = (result as { clerkUserId: string }[]).map((m) => m.clerkUserId);
        expect(ids).not.toContain(victim.admin.userId);
        expect(ids).not.toContain(victim.member.userId);
      },
    },
  },
  {
    name: "locations.listMemberAccess returns none of B's members",
    attack: (p) => locations.listMemberAccess(p),
    expect: {
      check: (result, victim) => {
        const ids = (result as { clerkUserId: string }[]).map((m) => m.clerkUserId);
        expect(ids).not.toContain(victim.member.userId);
      },
    },
  },
  {
    name: "locations.setMemberLocations cannot change B's member",
    attack: (p, v) => locations.setMemberLocations(p, { clerkUserId: v.member.userId, locationIds: [] }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "locations.setMemberLocations cannot give A's member B's location",
    attack: (p, v) => locations.setMemberLocations(p, { clerkUserId: A.member.userId, locationIds: [v.locationIds[1]] }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "organizations.setFreeTextEnabled changes only A",
    attack: async (p, v) => {
      await organizations.setFreeTextEnabled(p, { enabled: false });
      return db.organization.findUniqueOrThrow({ where: { id: v.organizationId } });
    },
    expect: { check: (result) => expect((result as { freeTextEnabled: boolean }).freeTextEnabled).toBe(false) },
  },
  {
    name: "organizations.setMinSampleSize changes only A",
    attack: async (p, v) => {
      await organizations.setMinSampleSize(p, { minSampleSize: 5 });
      return db.organization.findUniqueOrThrow({ where: { id: v.organizationId } });
    },
    expect: { check: (result) => expect((result as { minSampleSize: number }).minSampleSize).toBe(30) },
  },
  {
    name: "surveys.listSurveys returns none of B's surveys",
    attack: (p) => surveys.listSurveys(p),
    expect: {
      check: (result, victim) => expect((result as { id: string }[]).map((s) => s.id)).not.toContain(victim.surveyId),
    },
  },
  {
    name: "surveys.getSurvey cannot read B's survey",
    attack: (p, v) => surveys.getSurvey(p, { surveyId: v.surveyId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "surveys.renameSurvey cannot change B's survey",
    attack: (p, v) => surveys.renameSurvey(p, { surveyId: v.surveyId, name: "pwned" }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "surveys.saveDraft cannot edit B's survey",
    attack: (p, v) =>
      surveys.saveDraft(p, { surveyId: v.surveyId, questions: [{ type: "NPS", text: "pwned", required: true }] }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "surveys.publishSurvey cannot publish B's survey",
    attack: (p, v) => surveys.publishSurvey(p, { surveyId: v.surveyId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "surveys.archiveSurvey cannot archive B's survey",
    attack: (p, v) => surveys.archiveSurvey(p, { surveyId: v.surveyId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "devices.listDevices returns none of B's devices",
    attack: (p) => devices.listDevices(p),
    expect: { check: (result) => expect((result as { id: string }[]).map((d) => d.id)).not.toContain(bDeviceId) },
  },
  {
    name: "devices.createDevice cannot use B's location",
    attack: (p, v) => devices.createDevice(p, { name: "x", locationId: v.locationIds[0], surveyId: A.surveyId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "devices.createDevice cannot use B's survey",
    attack: (p, v) => devices.createDevice(p, { name: "x", locationId: A.locationIds[0], surveyId: v.surveyId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "devices.newPairingCode cannot re-pair B's device",
    attack: (p) => devices.newPairingCode(p, { deviceId: bDeviceId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "devices.revokeDevice cannot revoke B's device",
    attack: (p) => devices.revokeDevice(p, { deviceId: bDeviceId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "responses.submitKioskResponse: A's kiosk cannot answer B's survey version",
    attack: async (_p, v) => responses.submitKioskResponse(aDevice, await responseAgainst(v.organizationId)),
    expect: { error: "VALIDATION_FAILED" },
  },
  {
    name: "responses.submitKioskResponse: A's kiosk cannot answer B's question inside A's own version",
    attack: async (_p, v) => {
      const own = await responseAgainst(A.organizationId);
      const theirs = await responseAgainst(v.organizationId);
      return responses.submitKioskResponse(aDevice, { ...own, answers: [...own.answers, ...theirs.answers] });
    },
    expect: { error: "VALIDATION_FAILED" },
  },
  {
    name: "responses.submitKioskBatch: B's survey version is rejected item by item",
    attack: async (_p, v) => responses.submitKioskBatch(aDevice, { responses: [await responseAgainst(v.organizationId)] }),
    expect: { check: (result) => expect((result as { result: string }[])[0]?.result).toBe("rejected") },
  },
  {
    name: "responses.submitKioskResponse: B's idempotency key neither blocks A nor reveals B's response",
    attack: async (_p, v) => {
      const key = randomUUID();
      const { code } = await devices.createDevice(v.admin, { name: "B kiosk 2", locationId: v.locationIds[0], surveyId: v.surveyId });
      const bDevice = await kiosk.authenticateDevice(`Bearer ${(await kiosk.pairDevice({ code })).token}`);
      const bResult = await responses.submitKioskResponse(bDevice, await responseAgainst(v.organizationId, key));
      const aResult = await responses.submitKioskResponse(aDevice, await responseAgainst(A.organizationId, key));
      return { aResult, bResult };
    },
    expect: {
      check: (result) => {
        const { aResult, bResult } = result as { aResult: responses.SubmitResult; bResult: responses.SubmitResult };
        expect(aResult.result).toBe("created");
        expect(aResult.responseId).not.toBe(bResult.responseId);
      },
    },
  },
  {
    name: "analytics.getResults shows none of B's responses",
    attack: async (p, v) => {
      await seedVictimResponse(v);
      const results = await analytics.getResults(p, {});
      // Earlier cases gave A responses of its own; those, and only those, may show.
      const own = await db.response.count({ where: { organizationId: p.organizationId, status: "ACCEPTED", overQuota: false } });
      const victimQuestionIds = (await db.question.findMany({ where: { organizationId: v.organizationId }, select: { id: true } })).map((q) => q.id);
      return { results, own, victimQuestionIds };
    },
    expect: {
      check: (result) => {
        const { results, own, victimQuestionIds } = result as { results: analytics.Results; own: number; victimQuestionIds: string[] };
        expect(results.counts.accepted).toBe(own);
        for (const q of results.questions) expect(victimQuestionIds).not.toContain(q.id);
      },
    },
  },
  {
    name: "analytics.getResults filtered to B's location or survey returns nothing",
    attack: async (p, v) => {
      await seedVictimResponse(v);
      return Promise.all([
        analytics.getResults(p, { locationId: v.locationIds[0] }),
        analytics.getResults(p, { surveyId: v.surveyId }),
      ]);
    },
    expect: { check: (result) => (result as unknown[]).forEach(noResults) },
  },
  {
    name: "analytics.getResults cannot filter by B's device",
    attack: (p) => analytics.getResults(p, { deviceId: bDeviceId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "analytics.getResults marks none of B's survey publishes or devices on the trend",
    attack: async (p) => (await analytics.getResults(p, {})).trend.events.map((e) => e.label),
    expect: {
      check: (labels) => {
        const text = (labels as string[]).join("\n");
        // A's own events are there (seeded today), B's are not.
        expect(text).toContain("A tablet");
        expect(text).toContain("a Survey version 1 published");
        expect(text).not.toContain("B tablet");
        expect(text).not.toContain("b Survey");
      },
    },
  },
  {
    name: "analytics.exportResponses contains none of B's responses",
    attack: async (p, v) => {
      await seedVictimResponse(v);
      const own = (await analytics.getResults(p, {})).counts.accepted;
      return { own, result: await csvExport.exportResponses(p, {}) };
    },
    expect: {
      check: (outcome) => {
        const { own, result } = outcome as { own: number; result: csvExport.ResponsesExport };
        expect(result.rows).toBe(own);
        expect(result.csv).not.toContain("b Main");
        expect(result.csv).not.toContain("b Survey");
      },
    },
  },
  {
    name: "analytics.exportResponses cannot filter by B's location, survey or device",
    attack: async (p, v) => {
      await seedVictimResponse(v);
      await expectAppError(csvExport.exportResponses(p, { deviceId: bDeviceId }), "NOT_FOUND");
      return Promise.all([
        csvExport.exportResponses(p, { locationId: v.locationIds[0] }),
        csvExport.exportResponses(p, { surveyId: v.surveyId }),
      ]);
    },
    expect: {
      check: (results) => {
        for (const r of results as csvExport.ResponsesExport[]) expect(r.rows).toBe(0);
      },
    },
  },
  {
    name: "comments.listWrittenAnswers shows none of B's written answers",
    attack: async (p, v) => {
      await seedVictimText(v, "ACCEPTED");
      return comments.listWrittenAnswers(p, {});
    },
    expect: { check: (result) => expect((result as comments.WrittenAnswers).answers.map((a) => a.text).join()).not.toContain("B secret") },
  },
  {
    name: "comments.revealAnswer cannot reveal B's answer",
    attack: async (p, v) => comments.revealAnswer(p, { answerId: (await seedVictimText(v, "ACCEPTED")).answerId }),
    expect: { error: "NOT_FOUND" },
  },
  {
    name: "review.listHeldAside lists none of B's held-aside responses",
    attack: async (p, v) => {
      const { responseId } = await seedVictimText(v, "SUSPECT");
      return { responseId, result: await review.listHeldAside(p) };
    },
    expect: {
      check: (outcome) => {
        const { responseId, result } = outcome as { responseId: string; result: { responses: { id: string }[] } };
        expect(result.responses.map((r) => r.id)).not.toContain(responseId);
      },
    },
  },
  {
    name: "review.releaseHeldAside cannot release B's response, which stays held aside",
    attack: async (p, v) => {
      const { responseId } = await seedVictimText(v, "SUSPECT");
      await expectAppError(review.releaseHeldAside(p, { responseId }), "NOT_FOUND");
      return db.response.findUniqueOrThrow({ where: { id: responseId } });
    },
    expect: { check: (result) => expect((result as { status: string }).status).toBe("SUSPECT") },
  },
  {
    name: "review.deleteHeldAside cannot delete B's response",
    attack: async (p, v) => {
      const { responseId } = await seedVictimText(v, "SUSPECT");
      await expectAppError(review.deleteHeldAside(p, { responseId }), "NOT_FOUND");
      return db.response.findUnique({ where: { id: responseId } });
    },
    expect: { check: (result) => expect(result).not.toBeNull() },
  },
  {
    name: "analytics.listFilterDevices returns none of B's devices",
    attack: (p) => analytics.listFilterDevices(p),
    expect: { check: (result) => expect((result as { id: string }[]).map((d) => d.id)).not.toContain(bDeviceId) },
  },
  {
    name: "analytics.getComparison lists none of B's locations and averages only A",
    attack: async (p, v) => {
      await seedVictimResponse(v);
      const own = (await analytics.getResults(p, {})).counts.accepted;
      return { own, result: await comparison.getComparison(p, {}) };
    },
    expect: {
      check: (outcome, victim) => {
        const { own, result } = outcome as { own: number; result: comparison.Comparison };
        for (const id of victim.locationIds) expect(result.locations.map((l) => l.id)).not.toContain(id);
        expect(result.organization.current.responses).toBe(own);
      },
    },
  },
  {
    name: "analytics.getTimesOfWeek counts none of B's responses",
    attack: async (p, v) => {
      await seedVictimResponse(v);
      const own = (await analytics.getResults(p, {})).counts.accepted;
      const result = await times.getTimesOfWeek(p, {});
      return { own, total: result.cells.reduce((sum, c) => sum + c.responses, 0) };
    },
    expect: { check: (outcome) => expect((outcome as { own: number; total: number }).total).toBe((outcome as { own: number }).own) },
  },
  {
    name: "audit.listAuditLog returns none of B's entries",
    attack: async (p, v) => {
      await audit.record({
        organizationId: v.organizationId,
        actorType: "system",
        actorId: "test",
        action: audit.AUDIT_ACTIONS.TENANT_SUSPENDED,
        targetType: "organization",
        targetId: v.organizationId,
      });
      return audit.listAuditLog(p);
    },
    expect: {
      check: (result, victim) => {
        for (const entry of result as { targetId: string }[]) expect(entry.targetId).not.toBe(victim.organizationId);
      },
    },
  },
];

describe("tenancy matrix: organisation A cannot touch organisation B", () => {
  for (const testCase of CROSS_TENANT_CASES) {
    it(testCase.name, async () => {
      const run = testCase.attack(A.admin, B);
      if ("error" in testCase.expect) {
        await expectAppError(run, testCase.expect.error);
      } else {
        testCase.expect.check(await run, B);
      }
    });
  }

  it("B's data is unchanged after every attack", async () => {
    const rows = await db.location.findMany({ where: { organizationId: B.organizationId }, orderBy: { name: "asc" } });
    expect(rows.map((r) => r.name)).toEqual(["b Branch", "b Main"]);
    const survey = await db.survey.findUniqueOrThrow({
      where: { id: B.surveyId },
      include: { versions: { include: { questions: true } } },
    });
    expect(survey).toMatchObject({ name: "b Survey", status: "PUBLISHED" });
    expect(survey.versions).toHaveLength(1);
    expect(survey.versions[0]?.questions.map((q) => q.text)).toEqual(["How was your visit?"]);
    const device = await db.device.findUniqueOrThrow({ where: { id: bDeviceId }, include: { sessions: true } });
    expect(device.revokedAt).toBeNull();
    expect(device.sessions).toHaveLength(1);
    expect(device.sessions[0]?.revokedAt).toBeNull();
  });
});

describe("authorization within a tenant: admin versus member", () => {
  it("a member sees only assigned locations", async () => {
    const result = await locations.listLocations(A.member);
    expect(result.map((l) => l.id)).toEqual([A.locationIds[0]]);
  });

  it("a member cannot read an unassigned location", async () => {
    await expectAppError(locations.getLocation(A.member, { locationId: A.locationIds[1] }), "NOT_FOUND");
  });

  it("a member cannot create, rename or delete locations", async () => {
    await expectAppError(locations.createLocation(A.member, { name: "New" }), "FORBIDDEN");
    await expectAppError(locations.renameLocation(A.member, { locationId: A.locationIds[0], name: "X" }), "FORBIDDEN");
    await expectAppError(locations.deleteLocation(A.member, { locationId: A.locationIds[0] }), "FORBIDDEN");
  });

  it("a member can read surveys but cannot build, publish or archive them", async () => {
    expect((await surveys.listSurveys(A.member)).map((s) => s.id)).toContain(A.surveyId);
    await expectAppError(surveys.createSurvey(A.member, { name: "X" }), "FORBIDDEN");
    await expectAppError(surveys.saveDraft(A.member, { surveyId: A.surveyId, questions: [] }), "FORBIDDEN");
    await expectAppError(surveys.publishSurvey(A.member, { surveyId: A.surveyId }), "FORBIDDEN");
    await expectAppError(surveys.archiveSurvey(A.member, { surveyId: A.surveyId }), "FORBIDDEN");
  });

  it("an admin assigns a member to locations; the member's access follows", async () => {
    await locations.setMemberLocations(A.admin, { clerkUserId: A.member.userId, locationIds: A.locationIds });
    const access = await locations.listMemberAccess(A.admin);
    expect(access.find((m) => m.clerkUserId === A.member.userId)?.locationIds.sort()).toEqual([...A.locationIds].sort());
    await locations.setMemberLocations(A.admin, { clerkUserId: A.member.userId, locationIds: [A.locationIds[0]] });
    const after = await locations.listMemberAccess(A.admin);
    expect(after.find((m) => m.clerkUserId === A.member.userId)?.locationIds).toEqual([A.locationIds[0]]);
  });

  it("members cannot manage location access or settings; admins need no assignment", async () => {
    await expectAppError(locations.listMemberAccess(A.member), "FORBIDDEN");
    await expectAppError(locations.setMemberLocations(A.member, { clerkUserId: A.member.userId, locationIds: [] }), "FORBIDDEN");
    await expectAppError(organizations.setFreeTextEnabled(A.member, { enabled: true }), "FORBIDDEN");
    await expectAppError(locations.setMemberLocations(A.admin, { clerkUserId: A.admin.userId, locationIds: [] }), "CONFLICT");
  });

  it("a location with collected data cannot be deleted", async () => {
    const loc = await locations.createLocation(A.admin, { name: "a With Device" });
    await db.device.create({
      data: { organizationId: A.organizationId, locationId: loc.id, surveyId: A.surveyId, name: "Tablet" },
    });
    await expectAppError(locations.deleteLocation(A.admin, { locationId: loc.id }), "CONFLICT");
  });

  it("a member cannot read the audit log", async () => {
    await expectAppError(audit.listAuditLog(A.member), "FORBIDDEN");
  });

  it("an admin can create a location in their own organisation", async () => {
    const created = await locations.createLocation(A.admin, { name: "a Kiosk Corner" });
    const row = await db.location.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.organizationId).toBe(A.organizationId);
  });

  it("invalid input is rejected before touching the database", async () => {
    await expect(locations.getLocation(A.admin, { locationId: "not-a-uuid" })).rejects.toThrow();
    await expect(locations.createLocation(A.admin, { name: "   " })).rejects.toThrow();
  });
});
