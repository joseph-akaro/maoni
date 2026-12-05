import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import * as surveys from "@/modules/surveys/service";
import { createTestDb } from "../helpers/db";
import { seedTenant, type Tenant } from "../helpers/fixtures";

// BR-03 (question types) and BR-04 (publishing creates a version; published
// versions never change, so responses stay linked to what was answered).

let db: PrismaClient;
let close: () => Promise<void>;
let T: Tenant;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  T = await seedTenant(db, "s");
});

afterAll(async () => {
  await close();
});

async function expectAppError(promise: Promise<unknown>, code: AppError["code"]) {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof AppError && e.code === code);
}

const allScoredAndChoice = [
  { type: "SMILEY", text: "How was your visit?" },
  { type: "RATING", text: "Rate the waiting time", required: false },
  { type: "NPS", text: "How likely are you to recommend us?" },
  { type: "SINGLE_CHOICE", text: "Which service?", options: ["Pharmacy", "Lab", "Consultation"] },
  { type: "MULTIPLE_CHOICE", text: "What went well?", options: ["Speed", "Friendliness"] },
];

describe("survey builder and versioning", () => {
  it("a new survey starts as an empty draft, version 1", async () => {
    const { id } = await surveys.createSurvey(T.admin, { name: "Patient experience" });
    const detail = await surveys.getSurvey(T.admin, { surveyId: id });
    expect(detail).toMatchObject({ status: "DRAFT", hasDraft: true, publishedVersion: null });
    expect(detail.latest).toMatchObject({ number: 1, publishedAt: null, questions: [] });
  });

  it("saves every non-text question type with options in order", async () => {
    const { id } = await surveys.createSurvey(T.admin, { name: "All types" });
    const saved = await surveys.saveDraft(T.admin, { surveyId: id, questions: allScoredAndChoice });
    expect(saved.questions.map((q) => q.type)).toEqual(["SMILEY", "RATING", "NPS", "SINGLE_CHOICE", "MULTIPLE_CHOICE"]);
    expect(saved.questions[1]?.required).toBe(false);
    expect(saved.questions[3]?.options.map((o) => o.label)).toEqual(["Pharmacy", "Lab", "Consultation"]);
  });

  it("publishing freezes the version; the next edit opens version 2 and leaves version 1 intact", async () => {
    const { id } = await surveys.createSurvey(T.admin, { name: "Versioned" });
    await surveys.saveDraft(T.admin, { surveyId: id, questions: [{ type: "SMILEY", text: "First wording" }] });
    expect(await surveys.publishSurvey(T.admin, { surveyId: id })).toEqual({ versionNumber: 1 });

    const draft = await surveys.saveDraft(T.admin, { surveyId: id, questions: [{ type: "SMILEY", text: "Second wording" }] });
    expect(draft.number).toBe(2);
    const detail = await surveys.getSurvey(T.admin, { surveyId: id });
    expect(detail).toMatchObject({ status: "PUBLISHED", hasDraft: true, publishedVersion: 1 });

    const v1 = await db.surveyVersion.findFirstOrThrow({ where: { surveyId: id, number: 1 }, include: { questions: true } });
    expect(v1.publishedAt).not.toBeNull();
    expect(v1.questions.map((q) => q.text)).toEqual(["First wording"]);

    expect(await surveys.publishSurvey(T.admin, { surveyId: id })).toEqual({ versionNumber: 2 });
    expect(await db.surveyVersion.count({ where: { surveyId: id } })).toBe(2);
  });

  it("saving a draft twice edits the same draft instead of creating versions", async () => {
    const { id } = await surveys.createSurvey(T.admin, { name: "Repeated saves" });
    await surveys.saveDraft(T.admin, { surveyId: id, questions: [{ type: "NPS", text: "A" }] });
    await surveys.saveDraft(T.admin, { surveyId: id, questions: [{ type: "NPS", text: "B" }, { type: "RATING", text: "C" }] });
    const versions = await db.surveyVersion.findMany({ where: { surveyId: id }, include: { questions: true } });
    expect(versions).toHaveLength(1);
    expect(versions[0]?.questions).toHaveLength(2);
  });

  it("cannot publish an empty survey or republish without changes", async () => {
    const { id } = await surveys.createSurvey(T.admin, { name: "Empty" });
    await expectAppError(surveys.publishSurvey(T.admin, { surveyId: id }), "VALIDATION_FAILED");
    await surveys.saveDraft(T.admin, { surveyId: id, questions: [{ type: "SMILEY", text: "Q" }] });
    await surveys.publishSurvey(T.admin, { surveyId: id });
    await expectAppError(surveys.publishSurvey(T.admin, { surveyId: id }), "CONFLICT");
  });

  it("free-text questions are refused while free text is off, and allowed (always optional) once on", async () => {
    const { id } = await surveys.createSurvey(T.admin, { name: "Free text" });
    const withText = [{ type: "TEXT", text: "Anything else?" }];
    await expectAppError(surveys.saveDraft(T.admin, { surveyId: id, questions: withText }), "VALIDATION_FAILED");

    await db.organization.update({ where: { id: T.organizationId }, data: { freeTextEnabled: true } });
    try {
      const saved = await surveys.saveDraft(T.admin, { surveyId: id, questions: withText });
      expect(saved.questions[0]).toMatchObject({ type: "TEXT", required: false, maxLength: 280 });
    } finally {
      await db.organization.update({ where: { id: T.organizationId }, data: { freeTextEnabled: false } });
    }
  });

  it("archived surveys cannot be edited or published", async () => {
    const { id } = await surveys.createSurvey(T.admin, { name: "Old" });
    await surveys.archiveSurvey(T.admin, { surveyId: id });
    await expectAppError(surveys.saveDraft(T.admin, { surveyId: id, questions: [] }), "CONFLICT");
    await expectAppError(surveys.publishSurvey(T.admin, { surveyId: id }), "CONFLICT");
  });

  it("rejects invalid question definitions", async () => {
    const { id } = await surveys.createSurvey(T.admin, { name: "Invalid" });
    const bad = [
      [{ type: "SINGLE_CHOICE", text: "One option", options: ["Only"] }],
      [{ type: "MULTIPLE_CHOICE", text: "Duplicates", options: ["Yes", "yes"] }],
      [{ type: "SMILEY", text: "   " }],
      [{ type: "SLIDER", text: "Unknown type" }],
    ];
    for (const questions of bad) {
      await expect(surveys.saveDraft(T.admin, { surveyId: id, questions })).rejects.toThrow();
    }
  });
});
