import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { listWrittenAnswers, revealAnswer } from "@/modules/analytics/comments";
import { AUDIT_ACTIONS, listAuditLog } from "@/modules/audit/service";
import { deleteHeldAside, listHeldAside, releaseHeldAside } from "@/modules/responses/review";
import { createTestDb } from "../helpers/db";
import { seedTenant, type Tenant } from "../helpers/fixtures";

// Written answers with masked details and audited reveal (BR-09), held-aside
// review (BR-13) and the audit log page.

let db: PrismaClient;
let close: () => Promise<void>;
let T: Tenant;
let textQuestionId: string;
let versionId: string;
let surveyId: string;

const NOW = new Date("2026-12-05T09:00:00Z");
const range = { from: "2026-12-01", to: "2026-12-04" };

async function addTextResponse(opts: {
  text: string;
  piiFlag?: boolean;
  locationId?: string;
  status?: "ACCEPTED" | "SUSPECT";
  at?: string;
}): Promise<{ responseId: string; answerId: string }> {
  const at = new Date(opts.at ?? "2026-12-02T08:00:00Z");
  const response = await db.response.create({
    data: {
      organizationId: T.organizationId,
      surveyId,
      surveyVersionId: versionId,
      locationId: opts.locationId ?? (T.locationIds[0] as string),
      source: "KIOSK",
      status: opts.status ?? "ACCEPTED",
      idempotencyKey: randomUUID(),
      occurredAt: at,
      receivedAt: at,
      answers: {
        create: { organizationId: T.organizationId, questionId: textQuestionId, textValue: opts.text, piiFlag: opts.piiFlag ?? false },
      },
    },
    include: { answers: true },
  });
  return { responseId: response.id, answerId: response.answers[0]?.id as string };
}

const usage = async () =>
  (await db.usageCounter.findMany({ where: { organizationId: T.organizationId } })).map((c) => [
    c.periodStart.toISOString().slice(0, 10),
    c.completedResponses,
  ]);

const auditActions = async () =>
  (await db.auditLog.findMany({ where: { organizationId: T.organizationId }, orderBy: { createdAt: "asc" } })).map((e) => [
    e.action,
    e.targetId,
  ]);

const rejectsWith = (promise: Promise<unknown>, code: AppError["code"]) =>
  expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  T = await seedTenant(db, "rv");
  const survey = await db.survey.create({
    data: {
      organizationId: T.organizationId,
      name: "Feedback",
      status: "PUBLISHED",
      versions: {
        create: {
          organizationId: T.organizationId,
          number: 1,
          publishedAt: new Date("2026-11-01T00:00:00Z"),
          questions: { create: { organizationId: T.organizationId, position: 0, type: "TEXT", text: "Tell us more" } },
        },
      },
    },
    include: { versions: { include: { questions: true } } },
  });
  surveyId = survey.id;
  versionId = survey.versions[0]?.id as string;
  textQuestionId = survey.versions[0]?.questions[0]?.id as string;
});

afterAll(async () => {
  await close();
});

describe("written answers (BR-09)", () => {
  let flagged: { responseId: string; answerId: string };
  let plain: { responseId: string; answerId: string };

  beforeAll(async () => {
    plain = await addTextResponse({ text: "Quick service", at: "2026-12-01T08:00:00Z" });
    flagged = await addTextResponse({ text: "Call me on 0712 345 678 please", piiFlag: true, at: "2026-12-03T08:00:00Z" });
    await addTextResponse({ text: "Branch was busy", locationId: T.locationIds[1], at: "2026-12-02T08:00:00Z" });
    await addTextResponse({ text: "spam spam", status: "SUSPECT", at: "2026-12-02T09:00:00Z" });
  });

  it("lists accepted written answers newest first, flagged ones masked, held-aside left out", async () => {
    const { answers, more } = await listWrittenAnswers(T.admin, range, NOW);
    expect(more).toBe(false);
    expect(answers.map((a) => [a.text, a.masked, a.locationName])).toEqual([
      ["Call me on ••• please", true, "rv Main"],
      ["Branch was busy", false, "rv Branch"],
      ["Quick service", false, "rv Main"],
    ]);
  });

  it("shows members only their assigned locations, still masked", async () => {
    const { answers } = await listWrittenAnswers(T.member, range, NOW);
    expect(answers.map((a) => a.text)).toEqual(["Call me on ••• please", "Quick service"]);
    await rejectsWith(listWrittenAnswers(T.member, { ...range, locationId: T.locationIds[1] }, NOW), "NOT_FOUND");
  });

  it("an admin reveal returns the full text and writes an audit record first", async () => {
    expect(await revealAnswer(T.admin, { answerId: flagged.answerId })).toBe("Call me on 0712 345 678 please");
    const entry = await db.auditLog.findFirstOrThrow({
      where: { organizationId: T.organizationId, action: AUDIT_ACTIONS.MASKED_TEXT_REVEALED, targetId: flagged.answerId },
    });
    expect(entry).toMatchObject({ actorType: "user", actorId: T.admin.userId, targetType: "answer" });
  });

  it("members cannot reveal; unflagged text needs no record; unknown answers are not found", async () => {
    await rejectsWith(revealAnswer(T.member, { answerId: flagged.answerId }), "FORBIDDEN");
    const before = (await auditActions()).length;
    expect(await revealAnswer(T.admin, { answerId: plain.answerId })).toBe("Quick service");
    expect((await auditActions()).length).toBe(before);
    await rejectsWith(revealAnswer(T.admin, { answerId: randomUUID() }), "NOT_FOUND");
    await expect(revealAnswer(T.admin, { answerId: "nope" })).rejects.toThrow();
  });
});

describe("held-aside responses (BR-13)", () => {
  it("only admins can list them; text is masked", async () => {
    const held = await addTextResponse({ text: "email me at a@b.co", piiFlag: true, status: "SUSPECT", at: "2026-11-30T08:00:00Z" });
    const { responses, total } = await listHeldAside(T.admin);
    expect(total).toBeGreaterThanOrEqual(1);
    const row = responses.find((r) => r.id === held.responseId);
    expect(row?.answers).toEqual([{ question: "Tell us more", value: "email me at •••" }]);
    expect(row?.surveyName).toBe("Feedback");
    await rejectsWith(listHeldAside(T.member), "FORBIDDEN");
  });

  it("release counts it once, in the month it arrived, and is audited", async () => {
    const { responseId } = await addTextResponse({ text: "maybe real", status: "SUSPECT", at: "2026-11-30T08:00:00Z" });
    await rejectsWith(releaseHeldAside(T.member, { responseId }), "FORBIDDEN");
    const before = await usage();
    await releaseHeldAside(T.admin, { responseId });
    expect((await db.response.findUniqueOrThrow({ where: { id: responseId } })).status).toBe("ACCEPTED");
    const after = await usage();
    const november = (rows: (string | number)[][]) => (rows.find((r) => r[0] === "2026-11-01")?.[1] as number | undefined) ?? 0;
    expect(november(after)).toBe(november(before) + 1);
    expect(await auditActions()).toContainEqual([AUDIT_ACTIONS.RESPONSE_RELEASED, responseId]);
    // A second release (or a release of an accepted response) does nothing and counts nothing.
    await rejectsWith(releaseHeldAside(T.admin, { responseId }), "NOT_FOUND");
    expect(await usage()).toEqual(after);
  });

  it("delete removes it and its answers for good, is audited, and works once", async () => {
    const { responseId, answerId } = await addTextResponse({ text: "junk", status: "SUSPECT" });
    await rejectsWith(deleteHeldAside(T.member, { responseId }), "FORBIDDEN");
    await deleteHeldAside(T.admin, { responseId });
    expect(await db.response.findUnique({ where: { id: responseId } })).toBeNull();
    expect(await db.answer.findUnique({ where: { id: answerId } })).toBeNull();
    expect(await auditActions()).toContainEqual([AUDIT_ACTIONS.RESPONSE_DELETED, responseId]);
    await rejectsWith(deleteHeldAside(T.admin, { responseId }), "NOT_FOUND");
  });

  it("cannot delete an accepted response through the held-aside path", async () => {
    const { responseId } = await addTextResponse({ text: "kept" });
    await rejectsWith(deleteHeldAside(T.admin, { responseId }), "NOT_FOUND");
    expect(await db.response.findUnique({ where: { id: responseId } })).not.toBeNull();
  });
});

describe("audit log", () => {
  it("admins see the organisation's entries newest first; members cannot", async () => {
    const entries = await listAuditLog(T.admin);
    expect(entries.map((e) => e.action)).toEqual(
      expect.arrayContaining([AUDIT_ACTIONS.MASKED_TEXT_REVEALED, AUDIT_ACTIONS.RESPONSE_RELEASED, AUDIT_ACTIONS.RESPONSE_DELETED]),
    );
    const times = entries.map((e) => e.createdAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    await rejectsWith(listAuditLog(T.member), "FORBIDDEN");
  });
});
