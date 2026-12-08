import "server-only";
import type { Principal } from "@/lib/tenancy";
import * as repo from "./repository";
import { REPORTING_TIME_ZONE, resolveFilter, scopeFor, scores, type ResultsFilter } from "./service";
import type { PeriodScores } from "./comparison";

// Day-of-week and hour-of-day view (BR-33): when responses arrive and when
// scores are weakest, in the reporting time zone, with the same filters and
// member scope as every other view.

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

export type TimeCell = PeriodScores & { weekday: number; hour: number };

export type TimesOfWeek = {
  filter: ResultsFilter;
  timeZone: string;
  minSample: number;
  // 7 x 24 cells, Monday 00:00 first; empty hours included as zero.
  cells: TimeCell[];
  byWeekday: (PeriodScores & { weekday: number })[];
  byHour: (PeriodScores & { hour: number })[];
  // The weekday and hour with the lowest score, among those with at least
  // minSample answers; null when none qualifies, so a thin hour is never named.
  weakest: Record<"csat" | "nps", { weekday: number | null; hour: number | null }>;
};

function lowest<T extends PeriodScores>(rows: T[], metric: "csat" | "nps"): T | null {
  let found: T | null = null;
  for (const row of rows) {
    const { value, smallSample } = row[metric];
    if (value === null || smallSample) continue;
    const best = found?.[metric].value;
    if (best === undefined || best === null || value < best) found = row;
  }
  return found;
}

const EMPTY: repo.ScoreCounts = { responses: 0, csatTotal: 0, csatSatisfied: 0, npsTotal: 0, npsPromoters: 0, npsDetractors: 0 };

function add(a: repo.ScoreCounts, b: repo.ScoreCounts): repo.ScoreCounts {
  return {
    responses: a.responses + b.responses,
    csatTotal: a.csatTotal + b.csatTotal,
    csatSatisfied: a.csatSatisfied + b.csatSatisfied,
    npsTotal: a.npsTotal + b.npsTotal,
    npsPromoters: a.npsPromoters + b.npsPromoters,
    npsDetractors: a.npsDetractors + b.npsDetractors,
  };
}

export async function getTimesOfWeek(principal: Principal, input: unknown, now: Date = new Date()): Promise<TimesOfWeek> {
  const { filter, minSample } = await resolveFilter(principal, input, now);
  const rows = await repo.byWeekdayHour(scopeFor(principal, filter, filter.from, filter.to), REPORTING_TIME_ZONE);
  const at = new Map(rows.map((r) => [`${r.weekday}:${r.hour}`, r]));

  const cells: TimeCell[] = [];
  const weekdays = Array.from({ length: 7 }, () => EMPTY);
  const hours = Array.from({ length: 24 }, () => EMPTY);
  for (let weekday = 1; weekday <= 7; weekday++) {
    for (let hour = 0; hour < 24; hour++) {
      const counts = at.get(`${weekday}:${hour}`) ?? EMPTY;
      cells.push({ weekday, hour, ...scores(counts, minSample) });
      weekdays[weekday - 1] = add(weekdays[weekday - 1] ?? EMPTY, counts);
      hours[hour] = add(hours[hour] ?? EMPTY, counts);
    }
  }
  const byWeekday = weekdays.map((counts, i) => ({ weekday: i + 1, ...scores(counts, minSample) }));
  const byHour = hours.map((counts, hour) => ({ hour, ...scores(counts, minSample) }));
  const weakestBy = (metric: "csat" | "nps") => ({
    weekday: lowest(byWeekday, metric)?.weekday ?? null,
    hour: lowest(byHour, metric)?.hour ?? null,
  });
  return {
    filter,
    timeZone: REPORTING_TIME_ZONE,
    minSample,
    cells,
    byWeekday,
    byHour,
    weakest: { csat: weakestBy("csat"), nps: weakestBy("nps") },
  };
}
