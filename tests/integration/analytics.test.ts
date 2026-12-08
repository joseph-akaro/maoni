import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { AppError } from "@/lib/errors";
import { getComparison, rankLocations } from "@/modules/analytics/comparison";
import { exportResponses } from "@/modules/analytics/export";
import { getResults, listFilterDevices } from "@/modules/analytics/service";
import { getTimesOfWeek } from "@/modules/analytics/times";
import * as devices from "@/modules/devices/service";
import * as organizations from "@/modules/organizations/service";
import * as surveys from "@/modules/surveys/service";
import { createTestDb } from "../helpers/db";
import { seedTenant, type Tenant } from "../helpers/fixtures";

// Dashboard figures (BR-10, BR-34) against hand-calculated examples, with
// member location scope (BR-02) and held-aside/over-quota exclusion (BR-13, BR-18).
// Days are in Africa/Nairobi (UTC+3).

let db: PrismaClient;
let close: () => Promise<void>;
let T: Tenant;
let smileyQuestionId: string;
let smileyVersionId: string;
let npsSurvey: { id: string; versionId: string; npsId: string; choiceId: string; optionIds: string[] };

const DAY = "2026-12-02";
const NOW = new Date("2026-12-05T09:00:00Z");
const range = { from: "2026-12-01", to: "2026-12-04" };

async function addResponse(opts: {
  surveyId: string;
  versionId: string;
  locationId: string;
  occurredAt: string;
  answers: { questionId: string; numberValue?: number; optionIds?: string[] }[];
  status?: "ACCEPTED" | "SUSPECT";
  overQuota?: boolean;
}) {
  const at = new Date(opts.occurredAt);
  await db.response.create({
    data: {
      organizationId: T.organizationId,
      surveyId: opts.surveyId,
      surveyVersionId: opts.versionId,
      locationId: opts.locationId,
      source: "KIOSK",
      status: opts.status ?? "ACCEPTED",
      overQuota: opts.overQuota ?? false,
      idempotencyKey: randomUUID(),
      occurredAt: at,
      receivedAt: at,
      answers: {
        create: opts.answers.map((a) => ({
          organizationId: T.organizationId,
          questionId: a.questionId,
          numberValue: a.numberValue ?? null,
          optionIds: a.optionIds ?? [],
        })),
      },
    },
  });
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  T = await seedTenant(db, "an");
  const q = await db.question.findFirstOrThrow({ where: { organizationId: T.organizationId } });
  smileyQuestionId = q.id;
  smileyVersionId = q.versionId;
  const [locA, locB] = T.locationIds as [string, string];

  // Smileys: location A scores 5, 4, 4, 3, 1; location B scores 5, 2. All on 2 Dec (local).
  const smiley = (locationId: string, score: number, occurredAt = `${DAY}T08:00:00Z`) =>
    addResponse({ surveyId: T.surveyId, versionId: smileyVersionId, locationId, occurredAt, answers: [{ questionId: smileyQuestionId, numberValue: score }] });
  for (const s of [5, 4, 4, 3, 1]) await smiley(locA, s);
  for (const s of [5, 2]) await smiley(locB, s);
  // Not scored: one held aside as suspect, one over quota.
  await addResponse({ surveyId: T.surveyId, versionId: smileyVersionId, locationId: locA, occurredAt: `${DAY}T09:00:00Z`, status: "SUSPECT", answers: [{ questionId: smileyQuestionId, numberValue: 5 }] });
  await addResponse({ surveyId: T.surveyId, versionId: smileyVersionId, locationId: locA, occurredAt: `${DAY}T09:00:00Z`, overQuota: true, answers: [{ questionId: smileyQuestionId, numberValue: 5 }] });
  // 22:30 UTC on 30 Nov is 01:30 on 1 Dec in Nairobi: inside the range. 20:30 UTC on 30 Nov is 23:30 local: outside.
  await smiley(locA, 5, "2026-11-30T22:30:00Z");
  await smiley(locA, 1, "2026-11-30T20:30:00Z");

  // NPS survey: scores 10, 9, 8, 6, 3, 10 and multiple choice [a, b], [a], [c].
  const { id } = await surveys.createSurvey(T.admin, { name: "NPS survey" });
  const version = await surveys.saveDraft(T.admin, {
    surveyId: id,
    questions: [
      { type: "NPS", text: "Recommend us?" },
      { type: "MULTIPLE_CHOICE", text: "What went well?", required: false, options: ["a", "b", "c"] },
    ],
  });
  await surveys.publishSurvey(T.admin, { surveyId: id });
  const [npsQ, choiceQ] = version.questions as [(typeof version.questions)[number], (typeof version.questions)[number]];
  npsSurvey = { id, versionId: version.id, npsId: npsQ.id, choiceId: choiceQ.id, optionIds: choiceQ.options.map((o) => o.id) };
  const [a, b, c] = npsSurvey.optionIds as [string, string, string];
  const picks: (string[] | null)[] = [[a, b], [a], [c], null, null, null];
  for (const [i, score] of [10, 9, 8, 6, 3, 10].entries()) {
    const pick = picks[i];
    await addResponse({
      surveyId: id,
      versionId: version.id,
      locationId: locA,
      occurredAt: "2026-12-03T10:00:00Z",
      answers: [{ questionId: npsQ.id, numberValue: score }, ...(pick ? [{ questionId: choiceQ.id, optionIds: pick }] : [])],
    });
  }
});

afterAll(async () => {
  await close();
});

describe("results for an admin (all locations)", () => {
  it("counts accepted responses only and shows held-aside and over-quota separately", async () => {
    const r = await getResults(T.admin, range, NOW);
    // 7 smileys on 2 Dec + 1 early on 1 Dec + 6 NPS = 14; the 23:30 local response on 30 Nov is outside.
    expect(r.counts).toEqual({ accepted: 14, suspect: 1, overQuota: 1 });
  });

  it("CSAT: 5 of 8 smiley answers are 4 or 5 = 62.5%, from 8 answers, a small sample", async () => {
    const r = await getResults(T.admin, range, NOW);
    expect(r.csat).toEqual({ value: 62.5, n: 8, smallSample: true });
  });

  it("NPS: 3 promoters and 2 detractors out of 6 = +16.7", async () => {
    const r = await getResults(T.admin, range, NOW);
    expect(r.nps.n).toBe(6);
    expect(r.nps.value).toBeCloseTo(16.667, 2);
  });

  it("distributions: every scale value listed, and multiple-choice shares are of respondents", async () => {
    const r = await getResults(T.admin, range, NOW);
    const smiley = r.questions.find((q) => q.id === smileyQuestionId);
    expect(smiley?.rows.map((row) => row.count)).toEqual([1, 1, 1, 2, 3]);
    expect(smiley?.average).toBeCloseTo(29 / 8, 5);
    const choice = r.questions.find((q) => q.id === npsSurvey.choiceId);
    expect(choice?.answered).toBe(3);
    expect(choice?.rows.map((row) => [row.label, row.count, Math.round(row.share)])).toEqual([
      ["a", 2, 67],
      ["b", 1, 33],
      ["c", 1, 33],
    ]);
    const npsQ = r.questions.find((q) => q.id === npsSurvey.npsId);
    expect(npsQ?.rows).toHaveLength(11);
    expect(npsQ?.score?.kind).toBe("nps");
  });

  it("trend: one point per local day, empty days as zero, response time read in Nairobi", async () => {
    const r = await getResults(T.admin, range, NOW);
    expect(r.trend.unit).toBe("day");
    expect(r.trend.points.map((p) => [p.period, p.responses])).toEqual([
      ["2026-12-01", 1],
      ["2026-12-02", 7],
      ["2026-12-03", 6],
      ["2026-12-04", 0],
    ]);
    expect(r.trend.points[1]?.csat).toMatchObject({ value: (4 / 7) * 100, n: 7 });
    expect(r.trend.points[3]?.csat.value).toBeNull();
  });

  it("filters by survey and by location", async () => {
    const bySurvey = await getResults(T.admin, { ...range, surveyId: npsSurvey.id }, NOW);
    expect(bySurvey.counts.accepted).toBe(6);
    expect(bySurvey.csat.n).toBe(0);
    const byLocation = await getResults(T.admin, { ...range, locationId: T.locationIds[1] }, NOW);
    expect(byLocation.counts.accepted).toBe(2);
    expect(byLocation.csat.value).toBe(50);
  });

  it("defaults to the last 30 days ending today in Nairobi, and switches to weeks for long ranges", async () => {
    const r = await getResults(T.admin, {}, NOW);
    expect(r.filter).toMatchObject({ from: "2026-11-06", to: "2026-12-05" });
    const long = await getResults(T.admin, { from: "2026-09-01", to: "2026-12-04" }, NOW);
    expect(long.trend.unit).toBe("week");
    expect(long.trend.points[0]?.period).toBe("2026-08-31"); // the Monday of 1 Sep
    expect(long.counts.accepted).toBe(15); // now includes the 30 Nov (local) response
  });

  it("previous period: the 4 days before (27-30 Nov) hold the one 23:30 local response, scoring 1", async () => {
    const r = await getResults(T.admin, range, NOW);
    expect(r.previous).toMatchObject({ from: "2026-11-27", to: "2026-11-30", responses: 1 });
    expect(r.previous.csat).toEqual({ value: 0, n: 1, smallSample: true });
    expect(r.previous.nps.value).toBeNull();
  });

  it("ranks questions lowest first: smiley (avg 3.63 of 1-5 = 66%) before NPS (avg 7.67 of 0-10 = 77%), choice last", async () => {
    const r = await getResults(T.admin, range, NOW);
    expect(r.questions.map((q) => q.id)).toEqual([smileyQuestionId, npsSurvey.npsId, npsSurvey.choiceId]);
  });

  it("filters by source and by device", async () => {
    expect((await getResults(T.admin, { ...range, source: "KIOSK" }, NOW)).counts.accepted).toBe(14);
    expect((await getResults(T.admin, { ...range, source: "PUBLIC_LINK" }, NOW)).counts.accepted).toBe(0);
    const { deviceId } = await devices.createDevice(T.admin, { name: "Idle tablet", locationId: T.locationIds[0], surveyId: T.surveyId });
    const byDevice = await getResults(T.admin, { ...range, deviceId }, NOW);
    expect(byDevice.counts.accepted).toBe(0); // the seeded responses came from no device
    expect((await listFilterDevices(T.admin)).map((d) => d.id)).toContain(deviceId);
    await expect(getResults(T.admin, { ...range, source: "EMAIL" }, NOW)).rejects.toThrow();
  });

  it("uses the organisation's minimum sample: 8 answers is small at 30 but not at 5", async () => {
    await expect(organizations.setMinSampleSize(T.member, { minSampleSize: 5 })).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "FORBIDDEN",
    );
    await expect(organizations.setMinSampleSize(T.admin, { minSampleSize: 0 })).rejects.toThrow();
    await organizations.setMinSampleSize(T.admin, { minSampleSize: 5 });
    try {
      const r = await getResults(T.admin, range, NOW);
      expect(r.minSample).toBe(5);
      expect(r.csat).toEqual({ value: 62.5, n: 8, smallSample: false });
    } finally {
      await organizations.setMinSampleSize(T.admin, { minSampleSize: 30 });
    }
  });

  it("rejects reversed and over-long ranges", async () => {
    await expect(getResults(T.admin, { from: "2026-12-04", to: "2026-12-01" }, NOW)).rejects.toThrow();
    await expect(getResults(T.admin, { from: "2025-01-01", to: "2026-12-04" }, NOW)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "VALIDATION_FAILED",
    );
  });
});

describe("results for a member (assigned to location A only)", () => {
  it("sees only location A: CSAT 4 of 6 = 66.7% (5, 4, 4, 3, 1 and the early 5)", async () => {
    const r = await getResults(T.member, range, NOW);
    expect(r.counts.accepted).toBe(12);
    expect(r.csat.n).toBe(6);
    expect(r.csat.value).toBeCloseTo(66.667, 2);
  });

  it("cannot filter to an unassigned location", async () => {
    await expect(getResults(T.member, { ...range, locationId: T.locationIds[1] }, NOW)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "NOT_FOUND",
    );
  });

  it("cannot filter by, or list, a device in an unassigned location", async () => {
    const { deviceId } = await devices.createDevice(T.admin, { name: "B tablet", locationId: T.locationIds[1], surveyId: T.surveyId });
    await expect(getResults(T.member, { ...range, deviceId }, NOW)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "NOT_FOUND",
    );
    expect((await listFilterDevices(T.member)).map((d) => d.id)).not.toContain(deviceId);
  });

  it("sees nothing at all when no location is assigned", async () => {
    const unassigned = { ...T.member, locationScope: { kind: "some" as const, locationIds: [] } };
    const r = await getResults(unassigned, range, NOW);
    expect(r.counts).toEqual({ accepted: 0, suspect: 0, overQuota: 0 });
    expect(r.questions).toEqual([]);
  });
});

describe("location comparison (BR-27 to BR-29)", () => {
  const byName = (c: Awaited<ReturnType<typeof getComparison>>) => new Map(c.locations.map((l) => [l.name, l]));

  it("ranks locations on CSAT with counts, previous period and the organisation average", async () => {
    const c = await getComparison(T.admin, range, NOW);
    expect(c.locations.map((l) => [l.name, l.rank])).toEqual([
      ["an Main", 1], // CSAT 4 of 6 = 66.7%
      ["an Branch", 2], // CSAT 1 of 2 = 50%
    ]);
    const main = byName(c).get("an Main");
    // 5 smileys + the early 5 on 1 Dec + 6 NPS responses
    expect(main?.current.responses).toBe(12);
    expect(main?.current.csat.value).toBeCloseTo(66.667, 2);
    expect(main?.current.csat).toMatchObject({ n: 6, smallSample: true });
    expect(main?.current.nps.value).toBeCloseTo(16.667, 2);
    // 27-30 Nov: one response at 23:30 local on 30 Nov, scoring 1
    expect(main?.previous.responses).toBe(1);
    expect(main?.previous.csat).toEqual({ value: 0, n: 1, smallSample: true });
    const branch = byName(c).get("an Branch");
    expect(branch?.current.csat).toEqual({ value: 50, n: 2, smallSample: true });
    expect(branch?.previous.csat.value).toBeNull();
    // Organisation: 5 of 8 smileys = 62.5%; NPS +16.7 from 6
    expect(c.organization.current.csat).toEqual({ value: 62.5, n: 8, smallSample: true });
    expect(c.organization.current.responses).toBe(14);
    expect(c.previousPeriod).toEqual({ from: "2026-11-27", to: "2026-11-30" });
  });

  it("ranks on NPS when asked; a location with no NPS answers has no rank and goes last", async () => {
    const c = await getComparison(T.admin, { ...range, rankBy: "nps" }, NOW);
    expect(c.rankBy).toBe("nps");
    expect(c.locations.map((l) => [l.name, l.rank])).toEqual([
      ["an Main", 1],
      ["an Branch", null],
    ]);
  });

  it("ignores location and device filters, and rejects an unknown ranking", async () => {
    const c = await getComparison(T.admin, { ...range, locationId: T.locationIds[1] }, NOW);
    expect(c.locations).toHaveLength(2);
    await expect(getComparison(T.admin, { ...range, rankBy: "volume" }, NOW)).rejects.toThrow();
  });

  it("a member sees only assigned locations, but the average covers the whole organisation", async () => {
    const c = await getComparison(T.member, range, NOW);
    expect(c.locations.map((l) => l.name)).toEqual(["an Main"]);
    expect(c.organization.current.csat).toEqual({ value: 62.5, n: 8, smallSample: true });
  });

  it("orders ties by name and puts unranked locations last", () => {
    const figure = (value: number | null) => ({ value, n: value === null ? 0 : 40, smallSample: value === null });
    const scores = (v: number | null) => ({ responses: 1, csat: figure(v), nps: figure(null) });
    const row = (name: string, v: number | null) => ({ id: name, name, current: scores(v), previous: scores(null) });
    const ranked = rankLocations([row("C", null), row("B", 80), row("A", 80), row("D", 90)], "csat");
    expect(ranked.map((r) => [r.name, r.rank])).toEqual([
      ["D", 1],
      ["A", 2],
      ["B", 3],
      ["C", null],
    ]);
  });
});

describe("day and hour view (BR-33)", () => {
  // Local (UTC+3) times: 7 smileys on Wednesday 2 Dec at 11:00, one on Tuesday 1 Dec at 01:30,
  // 6 NPS responses on Thursday 3 Dec at 13:00.
  it("puts each response in its local weekday and hour, with every empty hour present", async () => {
    const t = await getTimesOfWeek(T.admin, range, NOW);
    expect(t.cells).toHaveLength(168);
    const cell = (weekday: number, hour: number) => t.cells.find((c) => c.weekday === weekday && c.hour === hour);
    expect(cell(3, 11)?.responses).toBe(7);
    expect(cell(3, 11)?.csat.value).toBeCloseTo((4 / 7) * 100, 5);
    expect(cell(2, 1)?.responses).toBe(1);
    expect(cell(4, 13)?.responses).toBe(6);
    expect(cell(4, 13)?.nps.value).toBeCloseTo(16.667, 2);
    expect(t.cells.reduce((sum, c) => sum + c.responses, 0)).toBe(14); // suspect and over-quota excluded
    expect(t.byWeekday.map((d) => d.responses)).toEqual([0, 1, 7, 6, 0, 0, 0]);
    expect(t.byHour[11]?.responses).toBe(7);
    expect(t.byHour[13]?.responses).toBe(6);
  });

  it("names no weakest time while every day and hour is a small sample", async () => {
    const t = await getTimesOfWeek(T.admin, range, NOW);
    expect(t.weakest).toEqual({ csat: { weekday: null, hour: null }, nps: { weekday: null, hour: null } });
  });

  it("names the weakest day and hour once samples are large enough", async () => {
    await organizations.setMinSampleSize(T.admin, { minSampleSize: 5 });
    try {
      const t = await getTimesOfWeek(T.admin, range, NOW);
      // Tuesday's single answer (CSAT 100%) is below 5, so Wednesday (4 of 7) is named.
      expect(t.weakest.csat).toEqual({ weekday: 3, hour: 11 });
      expect(t.weakest.nps).toEqual({ weekday: 4, hour: 13 });
    } finally {
      await organizations.setMinSampleSize(T.admin, { minSampleSize: 30 });
    }
  });

  it("applies member scope: only location A's 5 Wednesday smileys", async () => {
    const t = await getTimesOfWeek(T.member, range, NOW);
    expect(t.cells.find((c) => c.weekday === 3 && c.hour === 11)?.responses).toBe(5);
    await expect(getTimesOfWeek(T.member, { ...range, locationId: T.locationIds[1] }, NOW)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "NOT_FOUND",
    );
  });
});

describe("trend grouping and event markers (BR-31)", () => {
  // A new device at location B on 1 Dec (13:00 local), and a new version of the
  // smiley survey published at 00:30 local on 3 Dec (21:30 UTC on 2 Dec).
  beforeAll(async () => {
    const locB = T.locationIds[1] as string;
    await db.device.create({
      data: { organizationId: T.organizationId, locationId: locB, surveyId: T.surveyId, name: "Door tablet", createdAt: new Date("2026-12-01T10:00:00Z") },
    });
    await db.surveyVersion.create({
      data: { organizationId: T.organizationId, surveyId: T.surveyId, number: 2, publishedAt: new Date("2026-12-02T21:30:00Z") },
    });
  });

  it("lists events in local time, each placed in its trend day", async () => {
    const r = await getResults(T.admin, range, NOW);
    expect(r.trend.events.map((e) => [e.kind, e.date, e.period, e.label])).toEqual([
      ["device_added", "2026-12-01", "2026-12-01", "Device Door tablet added at an Branch"],
      ["survey_published", "2026-12-03", "2026-12-03", "an Survey version 2 published"],
    ]);
  });

  it("applies the filter: members see no devices outside their locations; links-only hides devices; one device hides publishes", async () => {
    const kinds = async (principal: typeof T.admin, filter: object) =>
      (await getResults(principal, { ...range, ...filter }, NOW)).trend.events.map((e) => e.kind);
    expect(await kinds(T.member, {})).toEqual(["survey_published"]);
    expect(await kinds(T.admin, { source: "PUBLIC_LINK" })).toEqual(["survey_published"]);
    expect(await kinds(T.admin, { surveyId: npsSurvey.id })).toEqual([]);
    const door = await db.device.findFirstOrThrow({ where: { organizationId: T.organizationId, name: "Door tablet" } });
    expect(await kinds(T.admin, { deviceId: door.id })).toEqual(["device_added"]);
  });

  it("groups by month on request, with events in their month", async () => {
    const r = await getResults(T.admin, { ...range, unit: "month" }, NOW);
    expect(r.trend.unit).toBe("month");
    expect(r.trend.points.map((p) => [p.period, p.responses])).toEqual([["2026-12-01", 14]]);
    expect(r.trend.events.every((e) => e.period === "2026-12-01")).toBe(true);
  });

  it("chooses months for ranges over six months, and weeks when days are asked for over 92 days", async () => {
    const long = await getResults(T.admin, { from: "2026-06-01", to: "2026-12-04" }, NOW);
    expect(long.trend.unit).toBe("month");
    expect(long.trend.points.map((p) => p.period)).toEqual([
      "2026-06-01",
      "2026-07-01",
      "2026-08-01",
      "2026-09-01",
      "2026-10-01",
      "2026-11-01",
      "2026-12-01",
    ]);
    expect(long.trend.points.at(-2)?.responses).toBe(1); // the 23:30 local response on 30 Nov
    const days = await getResults(T.admin, { from: "2026-09-01", to: "2026-12-04", unit: "day" }, NOW);
    expect(days.trend.unit).toBe("week");
  });

  it("rejects an unknown grouping", async () => {
    await expect(getResults(T.admin, { ...range, unit: "year" }, NOW)).rejects.toThrow();
  });
});

// Minimal RFC 4180 reader for checking the export.
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const body = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\r" && body[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i++;
    } else cell += c;
  }
  return rows;
}

describe("CSV export (BR-11, NFR-08)", () => {
  let textSurveyId: string;

  // A survey with a written answer and a choice, answered once at location A on 4 Dec.
  beforeAll(async () => {
    const survey = await db.survey.create({
      data: {
        organizationId: T.organizationId,
        name: "Comments",
        status: "PUBLISHED",
        versions: {
          create: {
            organizationId: T.organizationId,
            number: 1,
            publishedAt: new Date("2026-11-01T00:00:00Z"),
            questions: {
              create: [
                { organizationId: T.organizationId, position: 0, type: "TEXT", text: "Anything else?" },
                {
                  organizationId: T.organizationId,
                  position: 1,
                  type: "SINGLE_CHOICE",
                  text: "Which desk?",
                  options: { create: [{ organizationId: T.organizationId, position: 0, label: "=Front" }] },
                },
              ],
            },
          },
        },
      },
      include: { versions: { include: { questions: { include: { options: true } } } } },
    });
    textSurveyId = survey.id;
    const version = survey.versions[0];
    if (!version) throw new Error("no version");
    const [text, choice] = version.questions.sort((a, b) => a.position - b.position);
    if (!text || !choice) throw new Error("no questions");
    const at = new Date("2026-12-04T07:00:00Z");
    await db.response.create({
      data: {
        organizationId: T.organizationId,
        surveyId: survey.id,
        surveyVersionId: version.id,
        locationId: T.locationIds[0] as string,
        source: "PUBLIC_LINK",
        idempotencyKey: randomUUID(),
        occurredAt: at,
        receivedAt: at,
        answers: {
          create: [
            { organizationId: T.organizationId, questionId: text.id, textValue: "=HYPERLINK(\"x\") call 0712 345 678", piiFlag: true },
            { organizationId: T.organizationId, questionId: choice.id, optionIds: [choice.options[0]?.id as string] },
          ],
        },
      },
    });
  });

  it("one row per accepted response, over-quota marked, held-aside left out", async () => {
    const result = await exportResponses(T.admin, range, NOW);
    const rows = parseCsv(result.csv);
    expect(result.filename).toBe("sikia-responses-2026-12-01-to-2026-12-04.csv");
    // 14 scored + 1 over quota + 1 comment = 16 rows; the suspect one is not exported.
    expect(result.rows).toBe(16);
    expect(rows).toHaveLength(17);
    const header = rows[0] as string[];
    const col = (name: string) => header.indexOf(name);
    expect(header.slice(0, 9)).toEqual([
      "Response ID",
      "Survey",
      "Version",
      "Location",
      "Device",
      "Source",
      "Answered at (Africa/Nairobi)",
      "Received at (Africa/Nairobi)",
      "Over plan limit",
    ]);
    expect(rows.slice(1).filter((r) => r[col("Over plan limit")] === "yes")).toHaveLength(1);
    // The 22:30 UTC response on 30 Nov is first, in local time.
    expect(rows[1]?.[col("Answered at (Africa/Nairobi)")]).toBe("2026-12-01 01:30:00");
  });

  it("neutralises formulas, masks likely personal details and writes choice labels", async () => {
    const result = await exportResponses(T.admin, { ...range, surveyId: textSurveyId }, NOW);
    const [header, row] = parseCsv(result.csv) as [string[], string[]];
    expect(header.slice(9)).toEqual(["Comments v1: Anything else?", "Comments v1: Which desk?"]);
    expect(row[col(header, "Source")]).toBe("Public link");
    expect(row[9]).toBe("'=HYPERLINK(\"x\") call •••");
    expect(row[10]).toBe("'=Front");
    expect(result.csv).not.toContain("0712");
  });

  it("scores are numbers and each survey's questions get their own columns", async () => {
    const result = await exportResponses(T.admin, { ...range, surveyId: npsSurvey.id }, NOW);
    const [header, ...rows] = parseCsv(result.csv) as [string[], ...string[][]];
    expect(header.slice(9)).toEqual(["NPS survey v1: Recommend us?", "NPS survey v1: What went well?"]);
    expect(rows.map((r) => r[9])).toEqual(["10", "9", "8", "6", "3", "10"]);
    expect(rows[0]?.[10]).toBe("a; b");
    expect(result.csv).toContain(",10,"); // unquoted number
  });

  it("members export only their assigned locations and cannot ask for another", async () => {
    const result = await exportResponses(T.member, range, NOW);
    const [header, ...rows] = parseCsv(result.csv) as [string[], ...string[][]];
    expect(new Set(rows.map((r) => r[col(header, "Location")]))).toEqual(new Set(["an Main"]));
    await expect(exportResponses(T.member, { ...range, locationId: T.locationIds[1] }, NOW)).rejects.toSatisfy(
      (e: unknown) => e instanceof AppError && e.code === "NOT_FOUND",
    );
  });
});

function col(header: string[], name: string): number {
  return header.indexOf(name);
}
