import "server-only";
import { AppError } from "@/lib/errors";
import { requireLocationAccess, type Principal } from "@/lib/tenancy";
import { SCALE, type QuestionType } from "@/modules/surveys/types";
import { csat, distribution, nps, SMALL_SAMPLE_DEFAULT, type DistributionRow, type Figure } from "./metrics";
import * as repo from "./repository";
import { DEFAULT_RANGE_DAYS, MAX_RANGE_DAYS, resultsFilterSchema } from "./schemas";

// Results for the dashboard (BR-10, BR-34; CLAUDE.md section 10). Counts and
// scores use accepted responses only; held-aside (suspect) and over-quota
// responses are counted separately and never scored. Members only ever see
// their assigned locations, enforced here rather than in the page.

// Organisations have no time-zone setting yet; days are reported in East Africa
// Time, where the first customers are. Becomes an organisation setting later.
export const REPORTING_TIME_ZONE = "Africa/Nairobi";
const DAY_MS = 86_400_000;
// Must match the ingestion bounds on occurredAt (responses/service.ts).
const CLOCK_AHEAD_MS = 5 * 60_000;
const MAX_OCCURRED_AGE_MS = 30 * DAY_MS;
const WEEKLY_AFTER_DAYS = 62;

export const SMILEY_LABELS = ["Very bad", "Bad", "Okay", "Good", "Very good"] as const;

export type ResultsFilter = { surveyId: string | null; locationId: string | null; from: string; to: string };

export type TrendPoint = { period: string; responses: number; csat: Figure; nps: Figure };

export type QuestionResult = {
  id: string;
  surveyName: string;
  versionNumber: number;
  type: QuestionType;
  text: string;
  answered: number;
  // CSAT for 1-5 questions, NPS for 0-10 questions.
  score: { kind: "csat" | "nps"; figure: Figure } | null;
  average: number | null;
  rows: DistributionRow[];
};

export type Results = {
  filter: ResultsFilter;
  timeZone: string;
  minSample: number;
  counts: { accepted: number; suspect: number; overQuota: number };
  csat: Figure;
  nps: Figure;
  trend: { unit: "day" | "week"; points: TrendPoint[] };
  questions: QuestionResult[];
};

export async function getResults(principal: Principal, input: unknown, now: Date = new Date()): Promise<Results> {
  const parsed = resultsFilterSchema.parse(input);
  const to = parsed.to ?? localDate(now, REPORTING_TIME_ZONE);
  const from = parsed.from ?? addDays(to, -(DEFAULT_RANGE_DAYS - 1));
  if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) {
    throw new AppError("VALIDATION_FAILED", `Choose a range of at most ${MAX_RANGE_DAYS} days`);
  }
  if (parsed.locationId) requireLocationAccess(principal, parsed.locationId);
  const filter: ResultsFilter = { surveyId: parsed.surveyId ?? null, locationId: parsed.locationId ?? null, from, to };

  const occurredFrom = zonedMidnightUtc(from, REPORTING_TIME_ZONE);
  const occurredTo = zonedMidnightUtc(addDays(to, 1), REPORTING_TIME_ZONE);
  const scope: repo.ResultsScope = {
    organizationId: principal.organizationId,
    surveyId: filter.surveyId,
    locationIds: filter.locationId
      ? [filter.locationId]
      : principal.locationScope.kind === "all"
        ? null
        : principal.locationScope.locationIds,
    occurredFrom: sqlTimestamp(occurredFrom),
    occurredTo: sqlTimestamp(occurredTo),
    receivedFrom: sqlTimestamp(new Date(occurredFrom.getTime() - CLOCK_AHEAD_MS)),
    receivedTo: sqlTimestamp(new Date(occurredTo.getTime() + MAX_OCCURRED_AGE_MS)),
  };
  const unit = daysBetween(from, to) + 1 > WEEKLY_AFTER_DAYS ? "week" : "day";

  const [statusCounts, answerCounts, answered, trendRows] = await Promise.all([
    repo.countByStatus(scope),
    repo.countAnswers(scope),
    repo.countAnswered(scope),
    repo.trend(scope, unit, REPORTING_TIME_ZONE),
  ]);
  const questions = await repo.findQuestions(
    principal.organizationId,
    answered.map((a) => a.questionId),
  );

  const minSample = SMALL_SAMPLE_DEFAULT;
  const sum = (key: keyof Omit<repo.TrendRow, "period">) => trendRows.reduce((total, row) => total + row[key], 0);

  return {
    filter,
    timeZone: REPORTING_TIME_ZONE,
    minSample,
    counts: {
      accepted: statusCounts.filter((c) => c.status === "ACCEPTED" && !c.overQuota).reduce((t, c) => t + c.n, 0),
      suspect: statusCounts.filter((c) => c.status === "SUSPECT").reduce((t, c) => t + c.n, 0),
      overQuota: statusCounts.filter((c) => c.status === "ACCEPTED" && c.overQuota).reduce((t, c) => t + c.n, 0),
    },
    csat: csat({ satisfied: sum("csatSatisfied"), total: sum("csatTotal") }, minSample),
    nps: nps({ promoters: sum("npsPromoters"), detractors: sum("npsDetractors"), total: sum("npsTotal") }, minSample),
    trend: { unit, points: fillPeriods(from, to, unit, trendRows, minSample) },
    questions: questionResults(questions, answerCounts, answered, minSample),
  };
}

function questionResults(
  questions: repo.QuestionMeta[],
  answerCounts: repo.AnswerCount[],
  answered: { questionId: string; n: number }[],
  minSample: number,
): QuestionResult[] {
  const answeredBy = new Map(answered.map((a) => [a.questionId, a.n]));
  return questions
    .map((q) => {
      const counts = new Map(answerCounts.filter((c) => c.questionId === q.id).map((c) => [c.key, c.n]));
      const n = answeredBy.get(q.id) ?? 0;
      const base = { id: q.id, surveyName: q.version.survey.name, versionNumber: q.version.number, type: q.type, text: q.text, answered: n };

      if (q.type === "SMILEY" || q.type === "RATING" || q.type === "NPS") {
        const { min, max } = SCALE[q.type];
        const values = Array.from({ length: max - min + 1 }, (_, i) => {
          const v = min + i;
          return { key: String(v), label: q.type === "SMILEY" ? `${SMILEY_LABELS[v - 1]} (${v})` : String(v) };
        });
        const { rows } = distribution(values, counts);
        const total = rows.reduce((t, r) => t + r.count, 0);
        const scoreSum = rows.reduce((t, r) => t + Number(r.key) * r.count, 0);
        const at = (test: (v: number) => boolean) => rows.filter((r) => test(Number(r.key))).reduce((t, r) => t + r.count, 0);
        const score =
          q.type === "NPS"
            ? { kind: "nps" as const, figure: nps({ promoters: at((v) => v >= 9), detractors: at((v) => v <= 6), total }, minSample) }
            : { kind: "csat" as const, figure: csat({ satisfied: at((v) => v >= 4), total }, minSample) };
        return { ...base, score, average: total === 0 ? null : scoreSum / total, rows };
      }
      if (q.type === "SINGLE_CHOICE" || q.type === "MULTIPLE_CHOICE") {
        const { rows } = distribution(q.options.map((o) => ({ key: o.id, label: o.label })), counts, n);
        return { ...base, score: null, average: null, rows };
      }
      // Free text: counted only. Reading it, with personal details masked, comes later.
      return { ...base, score: null, average: null, rows: [] };
    })
    .sort((a, b) => a.surveyName.localeCompare(b.surveyName) || b.versionNumber - a.versionNumber);
}

// Every day (or week) in the range, including empty ones, so gaps show as zero.
function fillPeriods(
  from: string,
  to: string,
  unit: "day" | "week",
  rows: repo.TrendRow[],
  minSample: number,
): TrendPoint[] {
  const byPeriod = new Map(rows.map((r) => [r.period, r]));
  const step = unit === "day" ? 1 : 7;
  const points: TrendPoint[] = [];
  for (let period = unit === "day" ? from : mondayOf(from); period <= to; period = addDays(period, step)) {
    const r = byPeriod.get(period);
    points.push({
      period,
      responses: r?.responses ?? 0,
      csat: csat({ satisfied: r?.csatSatisfied ?? 0, total: r?.csatTotal ?? 0 }, minSample),
      nps: nps({ promoters: r?.npsPromoters ?? 0, detractors: r?.npsDetractors ?? 0, total: r?.npsTotal ?? 0 }, minSample),
    });
  }
  return points;
}

// --- Calendar dates (YYYY-MM-DD) in a time zone --------------------------------

function toUtcMs(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

function mondayOf(date: string): string {
  const weekday = new Date(toUtcMs(date)).getUTCDay(); // 0 = Sunday
  return addDays(date, -((weekday + 6) % 7));
}

export function localDate(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

// How far the zone's wall clock is ahead of UTC at a given instant.
function offsetMs(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(at / 1000) * 1000;
}

// The UTC instant of local midnight at the start of a date.
export function zonedMidnightUtc(date: string, timeZone: string): Date {
  const wall = toUtcMs(date);
  const guess = wall - offsetMs(wall, timeZone);
  return new Date(wall - offsetMs(guess, timeZone));
}

// Matches the timestamp(3) columns, which hold UTC wall-clock time.
function sqlTimestamp(at: Date): string {
  return at.toISOString().slice(0, 23).replace("T", " ");
}
