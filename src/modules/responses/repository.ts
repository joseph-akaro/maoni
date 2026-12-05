import { getDb, type Db } from "@/lib/db";
import type { QuestionType } from "@/modules/surveys/types";

// Every function takes organizationId and filters by it (tenancy rule 3).

export type IngestionVersion = {
  id: string;
  number: number;
  publishedAt: Date;
  // When the next version was published, if this one has been replaced.
  replacedAt: Date | null;
  questions: { id: string; type: QuestionType; required: boolean; maxLength: number | null; optionIds: string[] }[];
};

export type NewAnswer = {
  questionId: string;
  numberValue: number | null;
  textValue: string | null;
  optionIds: string[];
  piiFlag: boolean;
};

export type NewResponse = {
  surveyId: string;
  surveyVersionId: string;
  locationId: string;
  deviceId: string | null;
  source: "KIOSK" | "PUBLIC_LINK";
  status: "ACCEPTED" | "SUSPECT";
  idempotencyKey: string;
  occurredAt: Date;
  receivedAt: Date;
};

export async function findIdByKey(organizationId: string, idempotencyKey: string, db: Db = getDb()) {
  const row = await db.response.findUnique({
    where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
    select: { id: true },
  });
  return row?.id ?? null;
}

// A published version of the given survey, with what is needed to check answers.
export async function findPublishedVersion(
  organizationId: string,
  surveyId: string,
  versionId: string,
  db: Db = getDb(),
): Promise<IngestionVersion | null> {
  const version = await db.surveyVersion.findFirst({
    where: { organizationId, surveyId, id: versionId, publishedAt: { not: null } },
    select: {
      id: true,
      number: true,
      publishedAt: true,
      questions: {
        select: { id: true, type: true, required: true, maxLength: true, options: { select: { id: true } } },
      },
    },
  });
  if (!version?.publishedAt) return null;
  const next = await db.surveyVersion.findFirst({
    where: { organizationId, surveyId, number: { gt: version.number }, publishedAt: { not: null } },
    orderBy: { number: "asc" },
    select: { publishedAt: true },
  });
  return {
    id: version.id,
    number: version.number,
    publishedAt: version.publishedAt,
    replacedAt: next?.publishedAt ?? null,
    questions: version.questions.map(({ options, ...q }) => ({ ...q, optionIds: options.map((o) => o.id) })),
  };
}

// Inserts the response and its answers. Returns null, writing nothing, if the
// idempotency key is already taken: ON CONFLICT DO NOTHING on the unique key
// makes a concurrent retry wait for the first insert and then skip.
export async function insertResponse(
  organizationId: string,
  response: NewResponse,
  answers: readonly NewAnswer[],
  db: Db = getDb(),
): Promise<string | null> {
  const [created] = await db.response.createManyAndReturn({
    data: [{ organizationId, ...response }],
    skipDuplicates: true,
    select: { id: true },
  });
  if (!created) return null;
  await db.answer.createMany({
    data: answers.map((a) => ({ organizationId, responseId: created.id, ...a })),
  });
  return created.id;
}

// Adds one completed response to the organisation's monthly counter.
export async function incrementUsage(organizationId: string, periodStart: Date, db: Db = getDb()) {
  await db.usageCounter.createMany({ data: [{ organizationId, periodStart }], skipDuplicates: true });
  await db.usageCounter.updateMany({
    where: { organizationId, periodStart },
    data: { completedResponses: { increment: 1 } },
  });
}
