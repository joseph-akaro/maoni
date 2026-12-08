import "server-only";
import { AppError } from "@/lib/errors";
import { canAccessLocation, requireLocationAccess, type Principal } from "@/lib/tenancy";
import { SCALE, type QuestionType } from "@/modules/surveys/types";
import { csat, distribution, nps, SMALL_SAMPLE_DEFAULT, type DistributionRow, type Figure } from "./metrics";
import * as repo from "./repository";
import { DEFAULT_RANGE_DAYS, MAX_RANGE_DAYS, resultsFilterSchema, trendUnitSchema, type TREND_UNITS } from "./schemas";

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
const MONTHLY_AFTER_DAYS = 183;
// Longer ranges are grouped by week even when days are asked for: too many bars to read.
const MAX_DAILY_DAYS = 92;

export const SMILEY_LABELS = ["Very bad", "Bad", "Okay", "Good", "Very good"] as const;

export type ResultsFilter = {
  surveyId: string | null;
  locationId: string | null;
  deviceId: string | null;
  source: "KIOSK" | "PUBLIC_LINK" | null;
  from: string;
  to: string;
};

// The same filter over the equally long period just before it (BR-30).
export type PeriodSummary = { from: string; to: string; responses: number; csat: Figure; nps: Figure };

export type TrendUnit = (typeof TREND_UNITS)[number];

export type TrendPoint = { period: string; responses: number; csat: Figure; nps: Figure };

// Something that happened which may explain a change in the trend (BR-31).
// Resolved issues join these in phase 3.
export type TrendEvent = {
  kind: "survey_published" | "device_added";
  at: string; // ISO instant
  date: string; // local calendar day
  period: string; // the trend point it falls in
  label: string;
};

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
  previous: PeriodSummary;
  trend: { unit: TrendUnit; points: TrendPoint[]; events: TrendEvent[] };
  questions: QuestionResult[];
};

export async function getResults(principal: Principal, input: unknown, now: Date = new Date()): Promise<Results> {
  const { filter, minSample } = await resolveFilter(principal, input, now);
  const scope = scopeFor(principal, filter, filter.from, filter.to);
  const length = daysBetween(filter.from, filter.to) + 1;
  const previousTo = addDays(filter.from, -1);
  const previousFrom = addDays(previousTo, -(length - 1));
  const unit = trendUnit(trendUnitSchema.parse(input).unit, length);

  const [statusCounts, answerCounts, answered, trendRows, previousTotals, events] = await Promise.all([
    repo.countByStatus(scope),
    repo.countAnswers(scope),
    repo.countAnswered(scope),
    repo.trend(scope, unit, REPORTING_TIME_ZONE),
    repo.totals(scopeFor(principal, filter, previousFrom, previousTo)),
    trendEvents(principal, filter, unit),
  ]);
  const questions = await repo.findQuestions(
    principal.organizationId,
    answered.map((a) => a.questionId),
  );

  const sum = (key: keyof repo.ScoreCounts) => trendRows.reduce((total, row) => total + row[key], 0);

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
    previous: { from: previousFrom, to: previousTo, ...scores(previousTotals, minSample) },
    trend: { unit, points: fillPeriods(filter.from, filter.to, unit, trendRows, minSample), events },
    questions: rankQuestions(questionResults(questions, answerCounts, answered, minSample)),
  };
}

function trendUnit(requested: TrendUnit | undefined, length: number): TrendUnit {
  if (requested === "day") return length > MAX_DAILY_DAYS ? "week" : "day";
  if (requested) return requested;
  return length > MONTHLY_AFTER_DAYS ? "month" : length > WEEKLY_AFTER_DAYS ? "week" : "day";
}

// Survey publishes and new devices within the range, under the same filter as
// the trend: devices only in locations the principal can see, and none when only
// public links are shown. Survey publishes apply to every location.
async function trendEvents(principal: Principal, filter: ResultsFilter, unit: TrendUnit): Promise<TrendEvent[]> {
  const from = zonedMidnightUtc(filter.from, REPORTING_TIME_ZONE);
  const to = zonedMidnightUtc(addDays(filter.to, 1), REPORTING_TIME_ZONE);
  const locationIds = filter.locationId ? [filter.locationId] : scopedLocationIds(principal);
  const [versions, devices] = await Promise.all([
    filter.deviceId ? [] : repo.listPublishedVersions(principal.organizationId, filter.surveyId, from, to),
    filter.source === "PUBLIC_LINK"
      ? []
      : repo.listAddedDevices(principal.organizationId, { locationIds, surveyId: filter.surveyId, deviceId: filter.deviceId }, from, to),
  ]);
  const event = (kind: TrendEvent["kind"], at: Date, label: string): TrendEvent => {
    const date = localDate(at, REPORTING_TIME_ZONE);
    return { kind, at: at.toISOString(), date, period: periodOf(date, unit), label };
  };
  return [
    ...versions.flatMap((v) =>
      v.publishedAt
        ? [event("survey_published", v.publishedAt, `${v.survey.name} version ${v.number} published`)]
        : [],
    ),
    ...devices.map((d) => event("device_added", d.createdAt, `Device ${d.name} added at ${d.location.name}`)),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

// Devices a principal may filter by: those in locations they can see.
export function listFilterDevices(principal: Principal) {
  return repo.listDevices(principal.organizationId, scopedLocationIds(principal));
}

// Validates the filter and applies defaults and access checks. Shared by every
// analytics view so they all filter the same way (BR-35).
export async function resolveFilter(
  principal: Principal,
  input: unknown,
  now: Date,
): Promise<{ filter: ResultsFilter; minSample: number }> {
  const parsed = resultsFilterSchema.parse(input);
  const to = parsed.to ?? localDate(now, REPORTING_TIME_ZONE);
  const from = parsed.from ?? addDays(to, -(DEFAULT_RANGE_DAYS - 1));
  if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) {
    throw new AppError("VALIDATION_FAILED", `Choose a range of at most ${MAX_RANGE_DAYS} days`);
  }
  if (parsed.locationId) requireLocationAccess(principal, parsed.locationId);
  if (parsed.deviceId) {
    const device = await repo.findDevice(principal.organizationId, parsed.deviceId);
    // A device elsewhere, or in a location the member cannot see, looks the same as none.
    if (!device || !canAccessLocation(principal, device.locationId)) throw new AppError("NOT_FOUND", "Device not found");
  }
  const minSample = (await repo.findMinSampleSize(principal.organizationId)) ?? SMALL_SAMPLE_DEFAULT;
  return {
    filter: {
      surveyId: parsed.surveyId ?? null,
      locationId: parsed.locationId ?? null,
      deviceId: parsed.deviceId ?? null,
      source: parsed.source ?? null,
      from,
      to,
    },
    minSample,
  };
}

function scopedLocationIds(principal: Principal): readonly string[] | null {
  return principal.locationScope.kind === "all" ? null : principal.locationScope.locationIds;
}

export function scopeFor(principal: Principal, filter: ResultsFilter, from: string, to: string): repo.ResultsScope {
  const occurredFrom = zonedMidnightUtc(from, REPORTING_TIME_ZONE);
  const occurredTo = zonedMidnightUtc(addDays(to, 1), REPORTING_TIME_ZONE);
  return {
    organizationId: principal.organizationId,
    surveyId: filter.surveyId,
    deviceId: filter.deviceId,
    source: filter.source,
    locationIds: filter.locationId ? [filter.locationId] : scopedLocationIds(principal),
    occurredFrom: sqlTimestamp(occurredFrom),
    occurredTo: sqlTimestamp(occurredTo),
    receivedFrom: sqlTimestamp(new Date(occurredFrom.getTime() - CLOCK_AHEAD_MS)),
    receivedTo: sqlTimestamp(new Date(occurredTo.getTime() + MAX_OCCURRED_AGE_MS)),
  };
}

export function scores(counts: repo.ScoreCounts, minSample: number): { responses: number; csat: Figure; nps: Figure } {
  return {
    responses: counts.responses,
    csat: csat({ satisfied: counts.csatSatisfied, total: counts.csatTotal }, minSample),
    nps: nps({ promoters: counts.npsPromoters, detractors: counts.npsDetractors, total: counts.npsTotal }, minSample),
  };
}

function isScaled(type: QuestionType): type is keyof typeof SCALE {
  return type === "SMILEY" || type === "RATING" || type === "NPS";
}

// Lowest-scoring questions first (BR-32), compared on their average as a share of
// the scale so 1-5 and 0-10 questions rank together. Unscored questions last.
export function rankQuestions(questions: QuestionResult[]): QuestionResult[] {
  const position = (q: QuestionResult) => {
    if (q.average === null || !isScaled(q.type)) return Number.POSITIVE_INFINITY;
    const { min, max } = SCALE[q.type];
    return (q.average - min) / (max - min);
  };
  return [...questions].sort((a, b) => position(a) - position(b) || a.surveyName.localeCompare(b.surveyName));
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

// Every day, week or month in the range, including empty ones, so gaps show as zero.
function fillPeriods(from: string, to: string, unit: TrendUnit, rows: repo.TrendRow[], minSample: number): TrendPoint[] {
  const byPeriod = new Map(rows.map((r) => [r.period, r]));
  const next = (period: string) => (unit === "day" ? addDays(period, 1) : unit === "week" ? addDays(period, 7) : nextMonth(period));
  const points: TrendPoint[] = [];
  for (let period = periodOf(from, unit); period <= to; period = next(period)) {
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

export function daysBetween(from: string, to: string): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / DAY_MS);
}

function mondayOf(date: string): string {
  const weekday = new Date(toUtcMs(date)).getUTCDay(); // 0 = Sunday
  return addDays(date, -((weekday + 6) % 7));
}

// The first day of the trend period a date falls in; matches date_trunc in the trend query.
export function periodOf(date: string, unit: TrendUnit): string {
  if (unit === "day") return date;
  if (unit === "week") return mondayOf(date);
  return `${date.slice(0, 7)}-01`;
}

function nextMonth(firstOfMonth: string): string {
  const [y, m] = firstOfMonth.split("-").map(Number) as [number, number];
  return fromUtcMs(Date.UTC(y, m, 1));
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
