import Link from "next/link";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { change } from "@/modules/analytics/metrics";
import {
  addDays,
  getResults,
  listFilterDevices,
  localDate,
  REPORTING_TIME_ZONE,
  type Results,
} from "@/modules/analytics/service";
import { listLocations } from "@/modules/locations/service";
import { listSurveys } from "@/modules/surveys/service";
import { loadPrincipal } from "../_lib/principal";
import { BarChart, DistributionBars, figureText, formatChange, formatNps, formatPercent, StatTile } from "./charts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const FILTER_KEYS = ["surveyId", "locationId", "deviceId", "source", "from", "to"] as const;

function readFilter(params: Record<string, string | string[] | undefined>) {
  const filter: Partial<Record<(typeof FILTER_KEYS)[number], string>> = {};
  for (const key of FILTER_KEYS) {
    const value = params[key];
    if (typeof value === "string" && value !== "") filter[key] = value;
  }
  return filter;
}

function shortDate(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(d)}/${Number(m)}`;
}

export default async function ResultsPage({ searchParams }: { searchParams: SearchParams }) {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  const requested = readFilter(await searchParams);

  let results: Results;
  let problem: string | null = null;
  try {
    results = await getResults(principal, requested);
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
  const preset = (days: number) => {
    const params = new URLSearchParams({ ...requested, from: addDays(today, -(days - 1)), to: today });
    return `/dashboard/results?${params.toString()}`;
  };
  const periodLabel = (period: string) => (trend.unit === "day" ? shortDate(period) : `wk ${shortDate(period)}`);
  const periodName = (period: string) => (trend.unit === "day" ? period : `week of ${period}`);

  return (
    <>
      <h1>Results</h1>
      <p className="muted small">
        Anonymous responses, {filter.from} to {filter.to} (days in East Africa Time).
        {principal.locationScope.kind === "some" ? " Showing only the locations assigned to you." : ""}
      </p>

      <form className="card filters" method="get">
        <select className="input" name="surveyId" defaultValue={filter.surveyId ?? ""} aria-label="Survey">
          <option value="">All surveys</option>
          {surveys.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select className="input" name="locationId" defaultValue={filter.locationId ?? ""} aria-label="Location">
          <option value="">{principal.locationScope.kind === "all" ? "All locations" : "All my locations"}</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select className="input" name="deviceId" defaultValue={filter.deviceId ?? ""} aria-label="Device">
          <option value="">All devices</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.revokedAt ? " (revoked)" : ""}
            </option>
          ))}
        </select>
        <select className="input" name="source" defaultValue={filter.source ?? ""} aria-label="Source">
          <option value="">Kiosks and links</option>
          <option value="KIOSK">Kiosks only</option>
          <option value="PUBLIC_LINK">Public links only</option>
        </select>
        <label className="check">
          From <input className="input date" type="date" name="from" defaultValue={filter.from} max={today} />
        </label>
        <label className="check">
          To <input className="input date" type="date" name="to" defaultValue={filter.to} max={today} />
        </label>
        <button className="button">Apply</button>
        <span className="small presets">
          Last <Link href={preset(7)}>7</Link> · <Link href={preset(30)}>30</Link> · <Link href={preset(90)}>90</Link>{" "}
          days
        </span>
      </form>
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
      {counts.suspect + counts.overQuota > 0 ? (
        <p className="muted small">
          Not counted in any figure: {counts.suspect} held aside as suspicious · {counts.overQuota} over the plan limit.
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
            <h2>Trend by {trend.unit}</h2>
            <BarChart
              title="Responses"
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
              domain={[-100, 100]}
              format={(v) => formatNps(v)}
              points={trend.points.map((p) => ({
                label: periodLabel(p.period),
                value: p.nps.value,
                title: `${periodName(p.period)}: NPS ${formatNps(p.nps.value)} from ${p.nps.n} answers`,
              }))}
            />
            <details>
              <summary>Show as a table</summary>
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">{trend.unit === "day" ? "Day" : "Week starting"}</th>
                    <th scope="col">Responses</th>
                    <th scope="col">CSAT</th>
                    <th scope="col">NPS</th>
                  </tr>
                </thead>
                <tbody>
                  {trend.points.map((p) => (
                    <tr key={p.period}>
                      <td>{p.period}</td>
                      <td className="num">{p.responses}</td>
                      <td className="num">
                        {formatPercent(p.csat.value)} <span className="muted">(n={p.csat.n})</span>
                      </td>
                      <td className="num">
                        {formatNps(p.nps.value)} <span className="muted">(n={p.nps.n})</span>
                      </td>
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
                  {q.answered} written {q.answered === 1 ? "answer" : "answers"}. Reading them, with personal details
                  hidden, comes in a later release.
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
