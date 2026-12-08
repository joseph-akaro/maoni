// Every metric is defined once, here (CLAUDE.md section 10). Pure functions,
// tested against hand-calculated examples.

// Below this many answers a figure is flagged as a small sample (BR-34).
// Admin-set in phase 2; this is the documented default.
export const SMALL_SAMPLE_DEFAULT = 30;

// A figure always travels with the number of answers behind it.
export type Figure = { value: number | null; n: number; smallSample: boolean };

function figure(value: number | null, n: number, minSample: number): Figure {
  return { value, n, smallSample: n < minSample };
}

// CSAT: share (%) of 1-5 answers scoring 4 or 5. Smileys use the same five points.
export function csat(counts: { satisfied: number; total: number }, minSample = SMALL_SAMPLE_DEFAULT): Figure {
  return figure(counts.total === 0 ? null : (counts.satisfied / counts.total) * 100, counts.total, minSample);
}

// NPS: % promoters (9-10) minus % detractors (0-6) on the 0-10 scale, from -100 to 100.
export function nps(
  counts: { promoters: number; detractors: number; total: number },
  minSample = SMALL_SAMPLE_DEFAULT,
): Figure {
  const value = counts.total === 0 ? null : ((counts.promoters - counts.detractors) / counts.total) * 100;
  return figure(value, counts.total, minSample);
}

export function isSatisfied(score: number): boolean {
  return score >= 4;
}
export function isPromoter(score: number): boolean {
  return score >= 9;
}
export function isDetractor(score: number): boolean {
  return score <= 6;
}

// Distribution: count and share of each answer value. Every possible value is
// listed, including those nobody chose, so the bars line up with the scale.
export type DistributionRow = { key: string; label: string; count: number; share: number };

export function distribution(
  values: readonly { key: string; label: string }[],
  counts: ReadonlyMap<string, number>,
  // For multiple choice the base is respondents, not ticks, so shares can sum past 100%.
  base?: number,
): { rows: DistributionRow[]; n: number } {
  const total = base ?? values.reduce((sum, v) => sum + (counts.get(v.key) ?? 0), 0);
  return {
    n: total,
    rows: values.map(({ key, label }) => {
      const count = counts.get(key) ?? 0;
      return { key, label, count, share: total === 0 ? 0 : (count / total) * 100 };
    }),
  };
}

// Change against the previous period (BR-30): a plain difference, in points for
// CSAT and NPS and in responses for counts. Empty when either side has no data.
export function change(current: number | null, previous: number | null): number | null {
  return current === null || previous === null ? null : current - previous;
}
