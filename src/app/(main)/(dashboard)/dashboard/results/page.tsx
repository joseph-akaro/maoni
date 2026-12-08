import Link from "next/link";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { change } from "@/modules/analytics/metrics";
import {
  getResults,
  listFilterDevices,
  localDate,
  REPORTING_TIME_ZONE,
  type Results,
  type TrendUnit,
} from "@/modules/analytics/service";
import { TREND_UNITS } from "@/modules/analytics/schemas";
import { listLocations } from "@/modules/locations/service";
import { listSurveys } from "@/modules/surveys/service";
import { FilterForm, readFilterParams } from "../_components/FilterForm";
import { loadPrincipal } from "../_lib/principal";
import { BarChart, type ChartMarker, DistributionBars, figureText, formatChange, formatNps, formatPercent, StatTile } from "./charts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(d)}/${Number(m)}`;
}

function monthName(date: string): string {
  const [y, m] = date.split("-");
  return `${MONTHS[Number(m) - 1]} ${y}`;
}

const PERIOD = {
  day: { label: shortDate, name: (p: string) => p, column: "Day" },
  week: { label: (p: string) => `wk ${shortDate(p)}`, name: (p: string) => `week of ${p}`, column: "Week starting" },
  month: { label: (p: string) => monthName(p).slice(0, 3), name: monthName, column: "Month" },
} satisfies Record<TrendUnit, { label: (p: string) => string; name: (p: string) => string; column: string }>;

function readUnit(value: string | string[] | undefined): TrendUnit | undefined {
  return TREND_UNITS.find((u) => u === value);
}

export default async function ResultsPage({ searchParams }: { searchParams: SearchParams }) {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  const params = await searchParams;
  const requested = readFilterParams(params);
  const unit = readUnit(params.unit);

  let results: Results;
  let problem: string | null = null;
  try {
    results = await getResults(principal, { ...requested, unit });
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof z.ZodError)) throw error;
    problem = error instanceof z.ZodError ? (error.issues[0]?.message ?? "Invalid filter") : error.message;
    results = await getResults(principal, {});
  }
  const [locations, surveys, devices] = await Promise.all([
    listLocations(principal),
    listSurveys(principal),
    listFilterDevices(principal),
  ]);
  const { filter, counts, trend, previous } = results;
  const vsPrevious = (text: string | null) => (text ? `${text} vs ${previous.from} to ${previous.to}` : null);
  const today = localDate(new Date(), REPORTING_TIME_ZONE);
  const { label: periodLabel, name: periodName, column: periodColumn } = PERIOD[trend.unit];
  // One marker per trend point, listing every event in it.
  const eventsIn = (period: string) => trend.events.filter((e) => e.period === period);
  const markers: ChartMarker[] = trend.points.flatMap((p, index) => {
    const events = eventsIn(p.period);
    return events.length === 0 ? [] : [{ index, title: `${periodName(p.period)}: ${events.map((e) => e.label).join("; ")}` }];
  });
  // The filter actually shown, so linked views and the file match the figures on the page.
  const filterQuery = new URLSearchParams(
    Object.entries(filter).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  ).toString();
  const exportHref = `/dashboard/results/export?${filterQuery}`;
  const unitHref = (u: TrendUnit) => `/dashboard/results?${new URLSearchParams({ ...requested, unit: u }).toString()}`;

  return (
    <>
      <h1>Results</h1>
      <p className="muted small">
        Anonymous responses, {filter.from} to {filter.to} (days in East Africa Time).
        {principal.locationScope.kind === "some" ? " Showing only the locations assigned to you." : ""}
      </p>

      <FilterForm
        path="/dashboard/results"
        filter={filter}
        requested={requested}
        today={today}
        allLocations={principal.locationScope.kind === "all"}
        surveys={surveys}
        locations={locations}
        devices={devices}
        keep={unit ? { unit } : {}}
      />
      {problem ? (
        <p className="error" role="alert">
          {problem}. Showing the last 30 days instead.
        </p>
      ) : null}

      <div className="stats">
        <StatTile
          label="Responses"
          value={String(counts.accepted)}
          n={counts.accepted}
          unit="respondents"
          change={vsPrevious(formatChange(change(counts.accepted, previous.responses), "responses"))}
        />
        <StatTile
          label="CSAT (4 or 5 out of 5)"
          value={formatPercent(results.csat.value)}
          n={results.csat.n}
          unit="answers"
          smallSample={results.csat.smallSample}
          minSample={results.minSample}
          change={vsPrevious(formatChange(change(results.csat.value, previous.csat.value), "points"))}
        />
        <StatTile
          label="NPS (−100 to +100)"
          value={formatNps(results.nps.value)}
          n={results.nps.n}
          unit="answers"
          smallSample={results.nps.smallSample}
          minSample={results.minSample}
          change={vsPrevious(formatChange(change(results.nps.value, previous.nps.value), "points"))}
        />
      </div>
      {counts.accepted + counts.overQuota > 0 ? (
        <p className="small">
          {/* A file download, so a plain link rather than client navigation. */}
          <a href={exportHref} download>
            Download these responses as CSV
          </a>{" "}
          <span className="muted">
            (one row per response, held-aside responses left out, likely personal details in written answers hidden)
          </span>
        </p>
      ) : null}
      {counts.suspect + counts.overQuota > 0 ? (
        <p className="muted small">
          Not counted in any figure:{" "}
          {principal.role === "ADMIN" && counts.suspect > 0 ? (
            <Link href="/dashboard/held-aside">{counts.suspect} held aside as suspicious</Link>
          ) : (
            `${counts.suspect} held aside as suspicious`
          )}{" "}
          · {counts.overQuota} over the plan limit.
        </p>
      ) : null}

      {counts.accepted === 0 ? (
        <div className="card">
          <p className="muted">
            No responses in this period yet. Pair a device on the <Link href="/dashboard/devices">Devices</Link> page
            and responses appear here as they arrive.
          </p>
        </div>
      ) : (
        <>
          <section className="card">
            <h2>
              Trend by {trend.unit}
              <span className="unit-switch">
                {TREND_UNITS.map((u, i) => (
                  <span key={u}>
                    {i > 0 ? " · " : ""}
                    <Link href={unitHref(u)} aria-current={u === trend.unit}>
                      {u}
                    </Link>
                  </span>
                ))}
              </span>
            </h2>
            {unit === "day" && trend.unit !== "day" ? (
              <p className="muted small">Ranges over 92 days are shown by week.</p>
            ) : null}
            <BarChart
              title="Responses"
              markers={markers}
              domain={[0, Math.max(...trend.points.map((p) => p.responses), 1)]}
              format={(v) => String(Math.round(v))}
              points={trend.points.map((p) => ({
                label: periodLabel(p.period),
                value: p.responses,
                title: `${periodName(p.period)}: ${p.responses} responses`,
              }))}
            />
            <BarChart
              title="CSAT %"
              markers={markers}
              domain={[0, 100]}
              format={(v) => `${Math.round(v)}%`}
              points={trend.points.map((p) => ({
                label: periodLabel(p.period),
                value: p.csat.value,
                title: `${periodName(p.period)}: CSAT ${formatPercent(p.csat.value)} from ${p.csat.n} answers`,
              }))}
            />
            <BarChart
              title="NPS"
              markers={markers}
              domain={[-100, 100]}
              format={(v) => formatNps(v)}
              points={trend.points.map((p) => ({
                label: periodLabel(p.period),
                value: p.nps.value,
                title: `${periodName(p.period)}: NPS ${formatNps(p.nps.value)} from ${p.nps.n} answers`,
              }))}
            />
            {trend.events.length > 0 ? (
              <ul className="events" aria-label="Events in this period">
                {trend.events.map((e) => (
                  <li key={`${e.kind}-${e.at}-${e.label}`}>
                    <span className="marker-dot" aria-hidden="true" />
                    {e.date}: {e.label}
                  </li>
                ))}
              </ul>
            ) : null}
            <details>
              <summary>Show as a table</summary>
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">{periodColumn}</th>
                    <th scope="col">Responses</th>
                    <th scope="col">CSAT</th>
                    <th scope="col">NPS</th>
                    <th scope="col">Events</th>
                  </tr>
                </thead>
                <tbody>
                  {trend.points.map((p) => (
                    <tr key={p.period}>
                      <td>{trend.unit === "month" ? monthName(p.period) : p.period}</td>
                      <td className="num">{p.responses}</td>
                      <td className="num">
                        {formatPercent(p.csat.value)} <span className="muted">(n={p.csat.n})</span>
                      </td>
                      <td className="num">
                        {formatNps(p.nps.value)} <span className="muted">(n={p.nps.n})</span>
                      </td>
                      <td>{eventsIn(p.period).map((e) => e.label).join("; ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </section>

          <h2 className="section-title">By question</h2>
          <p className="muted small">Lowest-scoring questions first, so the weakest part of the service is at the top.</p>
          {results.questions.map((q) => (
            <section className="card" key={q.id}>
              <div className="question-head">
                <h2>{q.text}</h2>
                {q.score ? (
                  <span className="score">
                    {q.score.kind === "csat" ? "CSAT" : "NPS"} <strong>{figureText(q.score.figure, q.score.kind)}</strong>
                    {q.score.figure.smallSample ? <span className="badge warning">small sample</span> : null}
                  </span>
                ) : null}
              </div>
              <p className="muted small">
                {q.surveyName} · version {q.versionNumber} · answered by {q.answered}
                {q.average !== null ? ` · average ${q.average.toFixed(1)}` : ""}
                {q.type === "MULTIPLE_CHOICE" ? " · people could pick several, so shares add up to more than 100%" : ""}
              </p>
              {q.type === "TEXT" ? (
                <p className="muted">
                  {q.answered} written {q.answered === 1 ? "answer" : "answers"}.{" "}
                  <Link href={`/dashboard/comments?${filterQuery}`}>
                    Read them
                  </Link>{" "}
                  with personal details hidden.
                </p>
              ) : (
                <DistributionBars rows={q.rows} />
              )}
            </section>
          ))}
        </>
      )}
    </>
  );
}
