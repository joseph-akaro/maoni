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

export type TrendRow = {
  period: string;
  responses: number;
  csatTotal: number;
  csatSatisfied: number;
  npsTotal: number;
  npsPromoters: number;
  npsDetractors: number;
};

// Accepted responses and score counts per day or week, in the reporting time zone.
// The thresholds mirror metrics.ts (isSatisfied, isPromoter, isDetractor).
export function trend(
  scope: ResultsScope,
  unit: "day" | "week",
  timeZone: string,
  db: Db = getDb(),
): Promise<TrendRow[]> {
  return db.$queryRaw<TrendRow[]>`
    SELECT
      to_char(date_trunc(${unit}, (r."occurredAt" AT TIME ZONE 'UTC') AT TIME ZONE ${timeZone}), 'YYYY-MM-DD') AS period,
      count(DISTINCT r.id)::int AS responses,
      count(*) FILTER (WHERE q.type IN ('SMILEY', 'RATING'))::int AS "csatTotal",
      count(*) FILTER (WHERE q.type IN ('SMILEY', 'RATING') AND a."numberValue" >= 4)::int AS "csatSatisfied",
      count(*) FILTER (WHERE q.type = 'NPS')::int AS "npsTotal",
      count(*) FILTER (WHERE q.type = 'NPS' AND a."numberValue" >= 9)::int AS "npsPromoters",
      count(*) FILTER (WHERE q.type = 'NPS' AND a."numberValue" <= 6)::int AS "npsDetractors"
    FROM "Response" r
    LEFT JOIN "Answer" a ON a."responseId" = r.id
    LEFT JOIN "Question" q ON q.id = a."questionId"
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
