import Link from "next/link";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { getComparison, type Comparison, type PeriodScores, type RankBy } from "@/modules/analytics/comparison";
import { change, type Figure } from "@/modules/analytics/metrics";
import { addDays, localDate, REPORTING_TIME_ZONE } from "@/modules/analytics/service";
import { listSurveys } from "@/modules/surveys/service";
import { loadPrincipal } from "../_lib/principal";
import { formatNps, formatPercent, ScoreBar } from "../results/charts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const KEYS = ["surveyId", "source", "from", "to", "rankBy"] as const;

function readParams(params: Record<string, string | string[] | undefined>) {
  const out: Partial<Record<(typeof KEYS)[number], string>> = {};
  for (const key of KEYS) {
    const value = params[key];
    if (typeof value === "string" && value !== "") out[key] = value;
  }
  return out;
}

const METRIC: Record<RankBy, { label: string; domain: [number, number]; format: (v: number | null) => string }> = {
  csat: { label: "CSAT", domain: [0, 100], format: formatPercent },
  nps: { label: "NPS", domain: [-100, 100], format: formatNps },
};

function signed(value: number | null): string {
  if (value === null) return "–";
  const rounded = Math.round(value);
  return rounded > 0 ? `+${rounded}` : rounded < 0 ? `−${Math.abs(rounded)}` : "±0";
}

export default async function ComparePage({ searchParams }: { searchParams: SearchParams }) {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  const requested = readParams(await searchParams);

  let comparison: Comparison;
  let problem: string | null = null;
  try {
    comparison = await getComparison(principal, requested);
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof z.ZodError)) throw error;
    problem = error instanceof z.ZodError ? (error.issues[0]?.message ?? "Invalid filter") : error.message;
    comparison = await getComparison(principal, {});
  }
  const surveys = await listSurveys(principal);
  const { filter, rankBy, minSample, organization, locations, previousPeriod } = comparison;
  const today = localDate(new Date(), REPORTING_TIME_ZONE);
  const link = (params: Record<string, string>) =>
    `/dashboard/compare?${new URLSearchParams({ ...requested, ...params }).toString()}`;
  const metricCell = (figure: Figure, kind: RankBy) => (
    <>
      {METRIC[kind].format(figure.value)}
      {figure.smallSample && figure.n > 0 ? (
        <>
          {" "}
          <span className="badge warning" title={`Fewer than ${minSample} answers: treat with care`}>
            small sample
          </span>
        </>
      ) : null}
    </>
  );
  const row = (name: string, current: PeriodScores, previous: PeriodScores, isAverage = false) => {
    const m = METRIC[rankBy];
    const value = current[rankBy].value;
    return (
      <>
        <td>{name}</td>
        <td className="num">{current.responses}</td>
        <td>
          <ScoreBar
            value={value}
            domain={m.domain}
            title={`${name}: ${m.label} ${m.format(value)} from ${current[rankBy].n} answers`}
          />
        </td>
        <td className="num">
          {metricCell(current.csat, "csat")} <span className="muted small">n={current.csat.n}</span>
        </td>
        <td className="num delta">{signed(change(current.csat.value, previous.csat.value))}</td>
        {isAverage ? <td /> : <td className="num delta">{signed(change(current.csat.value, organization.current.csat.value))}</td>}
        <td className="num">
          {metricCell(current.nps, "nps")} <span className="muted small">n={current.nps.n}</span>
        </td>
        <td className="num delta">{signed(change(current.nps.value, previous.nps.value))}</td>
        {isAverage ? <td /> : <td className="num delta">{signed(change(current.nps.value, organization.current.nps.value))}</td>}
      </>
    );
  };

  return (
    <>
      <h1>Compare locations</h1>
      <p className="muted small">
        {filter.from} to {filter.to}, ranked by {METRIC[rankBy].label}. Changes are in points against{" "}
        {previousPeriod.from} to {previousPeriod.to} and against the organisation average.
        {principal.locationScope.kind === "some"
          ? " You see your assigned locations and the average for the whole organisation."
          : ""}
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
        <select className="input" name="source" defaultValue={filter.source ?? ""} aria-label="Source">
          <option value="">Kiosks and links</option>
          <option value="KIOSK">Kiosks only</option>
          <option value="PUBLIC_LINK">Public links only</option>
        </select>
        <select className="input" name="rankBy" defaultValue={rankBy} aria-label="Rank by">
          <option value="csat">Rank by CSAT</option>
          <option value="nps">Rank by NPS</option>
        </select>
        <label className="check">
          From <input className="input date" type="date" name="from" defaultValue={filter.from} max={today} />
        </label>
        <label className="check">
          To <input className="input date" type="date" name="to" defaultValue={filter.to} max={today} />
        </label>
        <button className="button">Apply</button>
        <span className="small presets">
          Last <Link href={link({ from: addDays(today, -6), to: today })}>7</Link> ·{" "}
          <Link href={link({ from: addDays(today, -29), to: today })}>30</Link> ·{" "}
          <Link href={link({ from: addDays(today, -89), to: today })}>90</Link> days
        </span>
      </form>
      {problem ? (
        <p className="error" role="alert">
          {problem}. Showing the last 30 days instead.
        </p>
      ) : null}

      {locations.length === 0 ? (
        <div className="card">
          <p className="muted">
            {principal.locationScope.kind === "some"
              ? "No locations are assigned to you yet. Ask an admin to give you access."
              : "No locations yet. Add one on the Locations page."}
          </p>
        </div>
      ) : (
        <section className="card" style={{ overflowX: "auto" }}>
          <table className="data">
            <thead>
              <tr>
                <th scope="col" className="num">
                  Rank
                </th>
                <th scope="col">Location</th>
                <th scope="col" className="num">
                  Responses
                </th>
                <th scope="col">{METRIC[rankBy].label}</th>
                <th scope="col" className="num">
                  CSAT
                </th>
                <th scope="col" className="num">
                  vs previous
                </th>
                <th scope="col" className="num">
                  vs average
                </th>
                <th scope="col" className="num">
                  NPS
                </th>
                <th scope="col" className="num">
                  vs previous
                </th>
                <th scope="col" className="num">
                  vs average
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="average">
                <td />
                {row("Organisation average", organization.current, organization.previous, true)}
              </tr>
              {locations.map((l) => (
                <tr key={l.id}>
                  <td className="num">{l.rank ?? "–"}</td>
                  {row(l.name, l.current, l.previous)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">
            &ldquo;Small sample&rdquo; marks figures from fewer than {minSample} answers (change this in{" "}
            {principal.role === "ADMIN" ? <Link href="/dashboard/settings">Settings</Link> : "Settings"}). Locations with
            no answers are listed last without a rank.
          </p>
        </section>
      )}
    </>
  );
}
