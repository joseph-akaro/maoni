import "server-only";
import { z } from "zod";
import type { Principal } from "@/lib/tenancy";
import type { Figure } from "./metrics";
import * as repo from "./repository";
import { addDays, daysBetween, resolveFilter, scopeFor, scores, type ResultsFilter } from "./service";

// Location comparison (BR-27 to BR-29; CLAUDE.md section 10): locations ranked on
// CSAT or NPS for a period, each with its response count, a small-sample flag,
// its own previous period and the organisation average. Members see only their
// assigned locations, plus the organisation average, never other locations' figures.
// Location and device filters do not apply here: the view is across locations.

export const RANK_BY = ["csat", "nps"] as const;
export type RankBy = (typeof RANK_BY)[number];

export type PeriodScores = { responses: number; csat: Figure; nps: Figure };

export type LocationComparison = {
  id: string;
  name: string;
  // 1 for the best score; null when the location has no answers to rank on.
  rank: number | null;
  current: PeriodScores;
  previous: PeriodScores;
};

export type Comparison = {
  filter: ResultsFilter;
  rankBy: RankBy;
  minSample: number;
  previousPeriod: { from: string; to: string };
  // Every location in the organisation, whatever the viewer's scope (BR-29).
  organization: { current: PeriodScores; previous: PeriodScores };
  locations: LocationComparison[];
};

const comparisonInputSchema = z.object({ rankBy: z.enum(RANK_BY).optional() }).loose();

export async function getComparison(principal: Principal, input: unknown, now: Date = new Date()): Promise<Comparison> {
  const { rankBy = "csat", ...rest } = comparisonInputSchema.parse(input ?? {});
  const filterInput = Object.fromEntries(Object.entries(rest).filter(([key]) => key !== "locationId" && key !== "deviceId"));
  const { filter: resolved, minSample } = await resolveFilter(principal, filterInput, now);
  const filter: ResultsFilter = { ...resolved, locationId: null, deviceId: null };

  const length = daysBetween(filter.from, filter.to) + 1;
  const previousTo = addDays(filter.from, -1);
  const previousFrom = addDays(previousTo, -(length - 1));

  // The organisation average deliberately ignores the member's location scope:
  // it is one aggregate figure, not any single location's.
  const everyone: Principal = { ...principal, locationScope: { kind: "all" } };
  const scoped = principal.locationScope.kind === "all" ? null : principal.locationScope.locationIds;

  const [locations, current, previous, orgCurrent, orgPrevious] = await Promise.all([
    repo.listLocations(principal.organizationId, scoped),
    repo.totalsByLocation(scopeFor(principal, filter, filter.from, filter.to)),
    repo.totalsByLocation(scopeFor(principal, filter, previousFrom, previousTo)),
    repo.totals(scopeFor(everyone, filter, filter.from, filter.to)),
    repo.totals(scopeFor(everyone, filter, previousFrom, previousTo)),
  ]);

  const empty: repo.ScoreCounts = { responses: 0, csatTotal: 0, csatSatisfied: 0, npsTotal: 0, npsPromoters: 0, npsDetractors: 0 };
  const byLocation = (rows: repo.LocationScoreCounts[]) => new Map(rows.map((r) => [r.locationId, r]));
  const currentBy = byLocation(current);
  const previousBy = byLocation(previous);

  const rows = locations.map((l) => ({
    id: l.id,
    name: l.name,
    current: scores(currentBy.get(l.id) ?? empty, minSample),
    previous: scores(previousBy.get(l.id) ?? empty, minSample),
  }));

  return {
    filter,
    rankBy,
    minSample,
    previousPeriod: { from: previousFrom, to: previousTo },
    organization: { current: scores(orgCurrent, minSample), previous: scores(orgPrevious, minSample) },
    locations: rankLocations(rows, rankBy),
  };
}

// Best first; locations with nothing to rank on go last, by name.
export function rankLocations(rows: Omit<LocationComparison, "rank">[], rankBy: RankBy): LocationComparison[] {
  const value = (r: Omit<LocationComparison, "rank">) => r.current[rankBy].value;
  const sorted = [...rows].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null || vb === null) return va === vb ? a.name.localeCompare(b.name) : va === null ? 1 : -1;
    return vb - va || a.name.localeCompare(b.name);
  });
  return sorted.map((r, i) => ({ ...r, rank: value(r) === null ? null : i + 1 }));
}
