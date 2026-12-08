import { describe, expect, it } from "vitest";
import { change, csat, distribution, nps } from "@/modules/analytics/metrics";
import { addDays, localDate, zonedMidnightUtc } from "@/modules/analytics/service";

// Metric definitions (CLAUDE.md section 10) against hand-calculated examples.

describe("CSAT", () => {
  it("is the share of 4s and 5s: 7 of 10 answers is 70%", () => {
    expect(csat({ satisfied: 7, total: 10 })).toEqual({ value: 70, n: 10, smallSample: true });
  });
  it("is empty, not zero, with no answers", () => {
    expect(csat({ satisfied: 0, total: 0 })).toEqual({ value: null, n: 0, smallSample: true });
  });
  it("flags samples below the minimum (default 30) and not at it", () => {
    expect(csat({ satisfied: 20, total: 29 }).smallSample).toBe(true);
    expect(csat({ satisfied: 20, total: 30 }).smallSample).toBe(false);
    expect(csat({ satisfied: 1, total: 5 }, 5).smallSample).toBe(false);
  });
});

describe("NPS", () => {
  it("is % promoters minus % detractors: 5 promoters, 2 passives, 3 detractors is +20", () => {
    expect(nps({ promoters: 5, detractors: 3, total: 10 }).value).toBe(20);
  });
  it("ranges from -100 to 100", () => {
    expect(nps({ promoters: 0, detractors: 4, total: 4 }).value).toBe(-100);
    expect(nps({ promoters: 4, detractors: 0, total: 4 }).value).toBe(100);
    expect(nps({ promoters: 0, detractors: 0, total: 0 }).value).toBeNull();
  });
});

describe("distribution", () => {
  const values = ["1", "2", "3"].map((key) => ({ key, label: key }));
  it("lists every value with its count and share, including zeros", () => {
    const { rows, n } = distribution(values, new Map([["1", 1], ["3", 3]]));
    expect(n).toBe(4);
    expect(rows.map((r) => [r.key, r.count, r.share])).toEqual([["1", 1, 25], ["2", 0, 0], ["3", 3, 75]]);
  });
  it("uses respondents as the base when given, so multiple-choice shares can exceed 100% in total", () => {
    const { rows } = distribution(values, new Map([["1", 2], ["2", 1], ["3", 1]]), 2);
    expect(rows.map((r) => r.share)).toEqual([100, 50, 50]);
  });
});

describe("reporting dates", () => {
  it("finds local midnight in UTC, with and without daylight saving", () => {
    expect(zonedMidnightUtc("2026-12-01", "Africa/Nairobi").toISOString()).toBe("2026-11-30T21:00:00.000Z");
    expect(zonedMidnightUtc("2026-07-01", "Europe/London").toISOString()).toBe("2026-06-30T23:00:00.000Z");
    expect(zonedMidnightUtc("2026-01-01", "Europe/London").toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
  it("gives the local calendar date of an instant", () => {
    expect(localDate(new Date("2026-12-01T22:30:00Z"), "Africa/Nairobi")).toBe("2026-12-02");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("change against the previous period", () => {
  it("is the plain difference, and empty when either side has no data", () => {
    expect(change(62.5, 50)).toBe(12.5);
    expect(change(-20, 10)).toBe(-30);
    expect(change(null, 50)).toBeNull();
    expect(change(40, null)).toBeNull();
  });
});
