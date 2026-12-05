import { getDb, type Db } from "@/lib/db";
import type { QuestionInput } from "./schemas";
import type { SurveyRecord, SurveyStatus, SurveySummary, VersionRecord } from "./types";

// Every function takes organizationId and filters by it (tenancy rule 3).

const surveySelect = { id: true, name: true, status: true } as const;

const versionSelect = {
  id: true,
  number: true,
  publishedAt: true,
  questions: {
    orderBy: { position: "asc" },
    select: {
      id: true,
      position: true,
      type: true,
      text: true,
      required: true,
      maxLength: true,
      options: { orderBy: { position: "asc" }, select: { id: true, position: true, label: true } },
    },
  },
} as const;

export async function list(organizationId: string, db: Db = getDb()): Promise<SurveySummary[]> {
  const rows = await db.survey.findMany({
    where: { organizationId },
    orderBy: [{ status: "asc" }, { name: "asc" }],
    select: {
      ...surveySelect,
      updatedAt: true,
      versions: {
        where: { publishedAt: { not: null } },
        orderBy: { number: "desc" },
        take: 1,
        select: { number: true },
      },
    },
  });
  return rows.map(({ versions, ...s }) => ({ ...s, publishedVersion: versions[0]?.number ?? null }));
}

export function findById(organizationId: string, surveyId: string, db: Db = getDb()): Promise<SurveyRecord | null> {
  return db.survey.findFirst({ where: { organizationId, id: surveyId }, select: surveySelect });
}

export function create(organizationId: string, name: string, db: Db = getDb()): Promise<SurveyRecord> {
  return db.survey.create({
    data: { organizationId, name, versions: { create: { organizationId, number: 1 } } },
    select: surveySelect,
  });
}

export async function rename(organizationId: string, surveyId: string, name: string, db: Db = getDb()) {
  const result = await db.survey.updateMany({ where: { organizationId, id: surveyId }, data: { name } });
  return result.count > 0;
}

export async function setStatus(organizationId: string, surveyId: string, status: SurveyStatus, db: Db = getDb()) {
  const result = await db.survey.updateMany({ where: { organizationId, id: surveyId }, data: { status } });
  return result.count > 0;
}

// The highest-numbered version: the draft if one exists, otherwise the last published.
export function findLatestVersion(organizationId: string, surveyId: string, db: Db = getDb()): Promise<VersionRecord | null> {
  return db.surveyVersion.findFirst({
    where: { organizationId, surveyId },
    orderBy: { number: "desc" },
    select: versionSelect,
  });
}

export function findLatestPublishedVersion(
  organizationId: string,
  surveyId: string,
  db: Db = getDb(),
): Promise<VersionRecord | null> {
  return db.surveyVersion.findFirst({
    where: { organizationId, surveyId, publishedAt: { not: null } },
    orderBy: { number: "desc" },
    select: versionSelect,
  });
}

// Idempotent: if two admins open a new draft at once, both get the same row.
export async function createDraftVersion(
  organizationId: string,
  surveyId: string,
  number: number,
  db: Db = getDb(),
): Promise<VersionRecord> {
  await db.surveyVersion.createMany({ data: [{ organizationId, surveyId, number }], skipDuplicates: true });
  return db.surveyVersion.findFirstOrThrow({ where: { organizationId, surveyId, number }, select: versionSelect });
}

// Replaces a DRAFT version's questions. Published versions are never touched:
// the publishedAt filter makes this a no-op on them.
export async function replaceDraftQuestions(
  organizationId: string,
  versionId: string,
  questions: readonly QuestionInput[],
  db: Db = getDb(),
): Promise<boolean> {
  const draft = await db.surveyVersion.findFirst({
    where: { organizationId, id: versionId, publishedAt: null },
    select: { id: true },
  });
  if (!draft) return false;
  await db.question.deleteMany({ where: { organizationId, versionId } });
  if (questions.length === 0) return true;
  // Two bulk inserts regardless of survey size: questions, then all their options.
  const created = await db.question.createManyAndReturn({
    data: questions.map((q, position) => ({
      organizationId,
      versionId,
      position,
      type: q.type,
      text: q.text,
      required: q.type === "TEXT" ? false : q.required,
      maxLength: q.type === "TEXT" ? q.maxLength : null,
    })),
    select: { id: true, position: true },
  });
  const idByPosition = new Map(created.map((q) => [q.position, q.id]));
  const options = questions.flatMap((q, position) => {
    if (q.type !== "SINGLE_CHOICE" && q.type !== "MULTIPLE_CHOICE") return [];
    const questionId = idByPosition.get(position);
    if (!questionId) throw new Error(`Question at position ${position} was not created`);
    return q.options.map((label, i) => ({ organizationId, questionId, position: i, label }));
  });
  if (options.length > 0) await db.questionOption.createMany({ data: options });
  return true;
}

export async function markPublished(organizationId: string, versionId: string, db: Db = getDb()): Promise<boolean> {
  const result = await db.surveyVersion.updateMany({
    where: { organizationId, id: versionId, publishedAt: null },
    data: { publishedAt: new Date() },
  });
  return result.count === 1;
}
