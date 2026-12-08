import { Prisma } from "@/generated/prisma/client";
import { getDb, type Db } from "@/lib/db";
import type { QuestionType } from "@/modules/surveys/types";

// Direct indexed queries (NFR-13): no rollups until measured load needs them.
// Raw SQL only where Prisma cannot express it (time-zone buckets, unnest), always
// as tagged templates, so every value is a bound parameter. Every query is
// scoped by organizationId (tenancy rule 3).

export type ResultsScope = {
  organizationId: string;
  surveyId: string | null;
  deviceId: string | null;
  source: "KIOSK" | "PUBLIC_LINK" | null;
  // null: every location; an empty list: none.
  locationIds: readonly string[] | null;
  // UTC wall-clock timestamps "YYYY-MM-DD HH:MM:SS.mmm", matching the columns.
  occurredFrom: string;
  occurredTo: string;
  receivedFrom: string;
  receivedTo: string;
};

function where(scope: ResultsScope, { acceptedOnly }: { acceptedOnly: boolean }): Prisma.Sql {
  const parts = [
    Prisma.sql`r."organizationId" = ${scope.organizationId}::uuid`,
    Prisma.sql`r."occurredAt" >= ${scope.occurredFrom}::timestamp`,
    Prisma.sql`r."occurredAt" < ${scope.occurredTo}::timestamp`,
    // Lets the (organizationId, status, receivedAt) index narrow the scan: occurredAt
    // is kept within fixed bounds of receivedAt at ingestion.
    Prisma.sql`r."receivedAt" >= ${scope.receivedFrom}::timestamp`,
    Prisma.sql`r."receivedAt" < ${scope.receivedTo}::timestamp`,
  ];
  if (acceptedOnly) parts.push(Prisma.sql`r.status = 'ACCEPTED' AND r."overQuota" = false`);
  if (scope.surveyId) parts.push(Prisma.sql`r."surveyId" = ${scope.surveyId}::uuid`);
  if (scope.deviceId) parts.push(Prisma.sql`r."deviceId" = ${scope.deviceId}::uuid`);
  if (scope.source) parts.push(Prisma.sql`r.source = ${scope.source}::"ResponseSource"`);
  if (scope.locationIds) {
    parts.push(
      scope.locationIds.length === 0
        ? Prisma.sql`false`
        : Prisma.sql`r."locationId" IN (${Prisma.join(scope.locationIds.map((id) => Prisma.sql`${id}::uuid`))})`,
    );
  }
  return Prisma.join(parts, " AND ");
}

export type StatusCount = { status: "ACCEPTED" | "SUSPECT"; overQuota: boolean; n: number };

export function countByStatus(scope: ResultsScope, db: Db = getDb()): Promise<StatusCount[]> {
  return db.$queryRaw<StatusCount[]>`
    SELECT r.status::text AS status, r."overQuota" AS "overQuota", count(*)::int AS n
    FROM "Response" r
    WHERE ${where(scope, { acceptedOnly: false })}
    GROUP BY 1, 2`;
}

export type AnswerCount = { questionId: string; key: string; n: number };

// Per question: count of each score, each chosen option, and of text answers ("text").
export function countAnswers(scope: ResultsScope, db: Db = getDb()): Promise<AnswerCount[]> {
  const accepted = where(scope, { acceptedOnly: true });
  return db.$queryRaw<AnswerCount[]>`
    SELECT a."questionId"::text AS "questionId", a."numberValue"::text AS key, count(*)::int AS n
    FROM "Answer" a JOIN "Response" r ON r.id = a."responseId"
    WHERE ${accepted} AND a."numberValue" IS NOT NULL
    GROUP BY 1, 2
    UNION ALL
    SELECT a."questionId"::text, o.id::text, count(*)::int
    FROM "Answer" a JOIN "Response" r ON r.id = a."responseId" CROSS JOIN LATERAL unnest(a."optionIds") AS o(id)
    WHERE ${accepted}
    GROUP BY 1, 2
    UNION ALL
    SELECT a."questionId"::text, 'text', count(*)::int
    FROM "Answer" a JOIN "Response" r ON r.id = a."responseId"
    WHERE ${accepted} AND a."textValue" IS NOT NULL
    GROUP BY 1`;
}

// Number of responses that answered each question (the base for choice shares).
export function countAnswered(scope: ResultsScope, db: Db = getDb()): Promise<{ questionId: string; n: number }[]> {
  return db.$queryRaw<{ questionId: string; n: number }[]>`
    SELECT a."questionId"::text AS "questionId", count(*)::int AS n
    FROM "Answer" a JOIN "Response" r ON r.id = a."responseId"
    WHERE ${where(scope, { acceptedOnly: true })}
    GROUP BY 1`;
}

export type ScoreCounts = {
  responses: number;
  csatTotal: number;
  csatSatisfied: number;
  npsTotal: number;
  npsPromoters: number;
  npsDetractors: number;
};

export type TrendRow = ScoreCounts & { period: string };

// The thresholds mirror metrics.ts (isSatisfied, isPromoter, isDetractor).
const SCORE_COLUMNS = Prisma.sql`
      count(DISTINCT r.id)::int AS responses,
      count(*) FILTER (WHERE q.type IN ('SMILEY', 'RATING'))::int AS "csatTotal",
      count(*) FILTER (WHERE q.type IN ('SMILEY', 'RATING') AND a."numberValue" >= 4)::int AS "csatSatisfied",
      count(*) FILTER (WHERE q.type = 'NPS')::int AS "npsTotal",
      count(*) FILTER (WHERE q.type = 'NPS' AND a."numberValue" >= 9)::int AS "npsPromoters",
      count(*) FILTER (WHERE q.type = 'NPS' AND a."numberValue" <= 6)::int AS "npsDetractors"`;

const SCORED_JOIN = Prisma.sql`
    FROM "Response" r
    LEFT JOIN "Answer" a ON a."responseId" = r.id
    LEFT JOIN "Question" q ON q.id = a."questionId"`;

// Accepted responses and score counts for the whole scope.
export async function totals(scope: ResultsScope, db: Db = getDb()): Promise<ScoreCounts> {
  const [row] = await db.$queryRaw<ScoreCounts[]>`
    SELECT ${SCORE_COLUMNS}
    ${SCORED_JOIN}
    WHERE ${where(scope, { acceptedOnly: true })}`;
  return row ?? { responses: 0, csatTotal: 0, csatSatisfied: 0, npsTotal: 0, npsPromoters: 0, npsDetractors: 0 };
}

// Accepted responses and score counts per day, week or month, in the reporting time zone.
export function trend(
  scope: ResultsScope,
  unit: "day" | "week" | "month",
  timeZone: string,
  db: Db = getDb(),
): Promise<TrendRow[]> {
  return db.$queryRaw<TrendRow[]>`
    SELECT
      to_char(date_trunc(${unit}, (r."occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}), 'YYYY-MM-DD') AS period,
      ${SCORE_COLUMNS}
    ${SCORED_JOIN}
    WHERE ${where(scope, { acceptedOnly: true })}
    GROUP BY 1
    ORDER BY 1`;
}

export type QuestionMeta = {
  id: string;
  type: QuestionType;
  text: string;
  position: number;
  version: { number: number; survey: { id: string; name: string } };
  options: { id: string; label: string }[];
};

export function findQuestions(organizationId: string, ids: readonly string[], db: Db = getDb()): Promise<QuestionMeta[]> {
  return db.question.findMany({
    where: { organizationId, id: { in: [...ids] } },
    orderBy: [{ version: { number: "desc" } }, { position: "asc" }],
    select: {
      id: true,
      type: true,
      text: true,
      position: true,
      version: { select: { number: true, survey: { select: { id: true, name: true } } } },
      options: { orderBy: { position: "asc" }, select: { id: true, label: true } },
    },
  });
}

export async function findMinSampleSize(organizationId: string, db: Db = getDb()): Promise<number | null> {
  const organization = await db.organization.findUnique({ where: { id: organizationId }, select: { minSampleSize: true } });
  return organization?.minSampleSize ?? null;
}

export function findDevice(organizationId: string, deviceId: string, db: Db = getDb()) {
  return db.device.findFirst({ where: { organizationId, id: deviceId }, select: { id: true, locationId: true } });
}

// Devices for the filter list, revoked ones included: their responses still count.
export function listDevices(organizationId: string, locationIds: readonly string[] | null, db: Db = getDb()) {
  return db.device.findMany({
    where: { organizationId, ...(locationIds ? { locationId: { in: [...locationIds] } } : {}) },
    select: { id: true, name: true, locationId: true, revokedAt: true },
    orderBy: { name: "asc" },
  });
}

export type LocationScoreCounts = ScoreCounts & { locationId: string };

// Accepted responses and score counts per location, for comparisons (BR-27).
export function totalsByLocation(scope: ResultsScope, db: Db = getDb()): Promise<LocationScoreCounts[]> {
  return db.$queryRaw<LocationScoreCounts[]>`
    SELECT r."locationId"::text AS "locationId", ${SCORE_COLUMNS}
    ${SCORED_JOIN}
    WHERE ${where(scope, { acceptedOnly: true })}
    GROUP BY 1`;
}

export function listLocations(organizationId: string, locationIds: readonly string[] | null, db: Db = getDb()) {
  return db.location.findMany({
    where: { organizationId, ...(locationIds ? { id: { in: [...locationIds] } } : {}) },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export type WeekHourCounts = ScoreCounts & { weekday: number; hour: number };

// Accepted responses and score counts by local weekday (1 = Monday) and hour (BR-33).
export function byWeekdayHour(scope: ResultsScope, timeZone: string, db: Db = getDb()): Promise<WeekHourCounts[]> {
  return db.$queryRaw<WeekHourCounts[]>`
    WITH local AS (
      SELECT r.id, (r."occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone} AS at
      FROM "Response" r
      WHERE ${where(scope, { acceptedOnly: true })}
    )
    SELECT extract(isodow FROM r.at)::int AS weekday, extract(hour FROM r.at)::int AS hour, ${SCORE_COLUMNS}
    FROM local r
    LEFT JOIN "Answer" a ON a."responseId" = r.id
    LEFT JOIN "Question" q ON q.id = a."questionId"
    GROUP BY 1, 2`;
}

// Events that can explain a change in a trend (BR-31). Times are UTC instants.

export function listPublishedVersions(
  organizationId: string,
  surveyId: string | null,
  from: Date,
  to: Date,
  db: Db = getDb(),
) {
  return db.surveyVersion.findMany({
    where: { organizationId, ...(surveyId ? { surveyId } : {}), publishedAt: { gte: from, lt: to } },
    select: { number: true, publishedAt: true, survey: { select: { name: true } } },
    orderBy: { publishedAt: "asc" },
  });
}

export function listAddedDevices(
  organizationId: string,
  filter: { locationIds: readonly string[] | null; surveyId: string | null; deviceId: string | null },
  from: Date,
  to: Date,
  db: Db = getDb(),
) {
  return db.device.findMany({
    where: {
      organizationId,
      createdAt: { gte: from, lt: to },
      ...(filter.locationIds ? { locationId: { in: [...filter.locationIds] } } : {}),
      ...(filter.surveyId ? { surveyId: filter.surveyId } : {}),
      ...(filter.deviceId ? { id: filter.deviceId } : {}),
    },
    select: { name: true, createdAt: true, location: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
}

// The scope as a Prisma filter on accepted responses (over-quota included).
function acceptedResponseWhere(scope: ResultsScope) {
  const at = (timestamp: string) => new Date(`${timestamp.replace(" ", "T")}Z`);
  return {
    organizationId: scope.organizationId,
    status: "ACCEPTED" as const,
    occurredAt: { gte: at(scope.occurredFrom), lt: at(scope.occurredTo) },
    receivedAt: { gte: at(scope.receivedFrom), lt: at(scope.receivedTo) },
    ...(scope.surveyId ? { surveyId: scope.surveyId } : {}),
    ...(scope.deviceId ? { deviceId: scope.deviceId } : {}),
    ...(scope.source ? { source: scope.source } : {}),
    ...(scope.locationIds ? { locationId: { in: [...scope.locationIds] } } : {}),
  };
}

// Accepted responses (over-quota included, held-aside excluded) with their answers,
// for the CSV export. Takes at most `limit` rows.
export function listResponsesForExport(scope: ResultsScope, limit: number, db: Db = getDb()) {
  return db.response.findMany({
    where: acceptedResponseWhere(scope),
    orderBy: [{ occurredAt: "asc" }, { id: "asc" }],
    take: limit,
    select: {
      id: true,
      surveyVersionId: true,
      source: true,
      overQuota: true,
      occurredAt: true,
      receivedAt: true,
      location: { select: { name: true } },
      device: { select: { name: true } },
      answers: { select: { questionId: true, numberValue: true, textValue: true, optionIds: true } },
    },
  });
}

export type ExportQuestion = QuestionMeta & { versionId: string };

// Every question of the given versions, in survey, version and position order.
export function listQuestionsForVersions(
  organizationId: string,
  versionIds: readonly string[],
  db: Db = getDb(),
): Promise<ExportQuestion[]> {
  return db.question.findMany({
    where: { organizationId, versionId: { in: [...versionIds] } },
    orderBy: [{ version: { survey: { name: "asc" } } }, { version: { number: "asc" } }, { position: "asc" }],
    select: {
      id: true,
      versionId: true,
      type: true,
      text: true,
      position: true,
      version: { select: { number: true, survey: { select: { id: true, name: true } } } },
      options: { orderBy: { position: "asc" }, select: { id: true, label: true } },
    },
  });
}

// Written answers on accepted responses in the scope, newest first.
export function listWrittenAnswers(scope: ResultsScope, limit: number, db: Db = getDb()) {
  return db.answer.findMany({
    where: { organizationId: scope.organizationId, textValue: { not: null }, response: acceptedResponseWhere(scope) },
    orderBy: [{ response: { occurredAt: "desc" } }, { id: "desc" }],
    take: limit,
    select: {
      id: true,
      textValue: true,
      piiFlag: true,
      question: { select: { text: true, version: { select: { number: true, survey: { select: { name: true } } } } } },
      response: { select: { occurredAt: true, location: { select: { name: true } } } },
    },
  });
}

export function findWrittenAnswer(organizationId: string, answerId: string, db: Db = getDb()) {
  return db.answer.findFirst({
    where: { organizationId, id: answerId, textValue: { not: null } },
    select: { id: true, textValue: true, piiFlag: true, responseId: true },
  });
}
