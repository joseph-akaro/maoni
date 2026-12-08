import { z } from "zod";
import { AppError } from "@/lib/errors";
import { listFilterDevices, localDate, REPORTING_TIME_ZONE } from "@/modules/analytics/service";
import { getTimesOfWeek, WEEKDAYS, type TimesOfWeek } from "@/modules/analytics/times";
import { listLocations } from "@/modules/locations/service";
import { listSurveys } from "@/modules/surveys/service";
import { FilterForm, readFilterParams } from "../_components/FilterForm";
import { loadPrincipal } from "../_lib/principal";
import { BarChart, formatNps, formatPercent } from "../results/charts";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const hourLabel = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
const hourRange = (hour: number) => `${hourLabel(hour)}–${hourLabel((hour + 1) % 24)}`;

// Five shades of one hue, light to dark; zero stays blank (sequential scale).
const SHADES = 5;
function shade(responses: number, max: number): number {
  if (responses === 0 || max === 0) return 0;
  return Math.min(SHADES, Math.ceil((responses / max) * SHADES));
}

export default async function TimesPage({ searchParams }: { searchParams: SearchParams }) {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  const requested = readFilterParams(await searchParams);

  let times: TimesOfWeek;
  let problem: string | null = null;
  try {
    times = await getTimesOfWeek(principal, requested);
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof z.ZodError)) throw error;
    problem = error instanceof z.ZodError ? (error.issues[0]?.message ?? "Invalid filter") : error.message;
    times = await getTimesOfWeek(principal, {});
  }
  const [locations, surveys, devices] = await Promise.all([
    listLocations(principal),
    listSurveys(principal),
    listFilterDevices(principal),
  ]);
  const { filter, cells, byWeekday, byHour, weakest, minSample } = times;
  const today = localDate(new Date(), REPORTING_TIME_ZONE);
  const total = byWeekday.reduce((t, d) => t + d.responses, 0);
  const max = Math.max(...cells.map((c) => c.responses), 0);
  const weekdayName = (weekday: number) => WEEKDAYS[weekday - 1] ?? "";
  const weakestText = (metric: "csat" | "nps") => {
    const w = weakest[metric];
    const parts = [
      w.weekday !== null ? weekdayName(w.weekday) : null,
      w.hour !== null ? hourRange(w.hour) : null,
    ].filter((p): p is string => p !== null);
    return parts.length ? parts.join(" · ") : null;
  };

  return (
    <>
      <h1>When</h1>
      <p className="muted small">
        Responses and scores by day of the week and hour, {filter.from} to {filter.to}, in East Africa Time.
        {principal.locationScope.kind === "some" ? " Showing only the locations assigned to you." : ""}
      </p>

      <FilterForm
        path="/dashboard/times"
        filter={filter}
        requested={requested}
        today={today}
        allLocations={principal.locationScope.kind === "all"}
        surveys={surveys}
        locations={locations}
        devices={devices}
      />
      {problem ? (
        <p className="error" role="alert">
          {problem}. Showing the last 30 days instead.
        </p>
      ) : null}

      {total === 0 ? (
        <div className="card">
          <p className="muted">No responses in this period yet.</p>
        </div>
      ) : (
        <>
          <section className="card">
            <h2>Weakest times</h2>
            <p>
              Lowest CSAT: <strong>{weakestText("csat") ?? "not enough answers yet"}</strong>
              <br />
              Lowest NPS: <strong>{weakestText("nps") ?? "not enough answers yet"}</strong>
            </p>
            <p className="muted small">
              Only days and hours with at least {minSample} answers are considered, so one bad visit at a quiet hour is
              not called a pattern.
            </p>
          </section>

          <section className="card">
            <h2>Responses by day and hour</h2>
            <div className="heatmap-wrap">
              <table className="heatmap" aria-label="Responses by day of week and hour">
                <thead>
                  <tr>
                    <th scope="col" />
                    {Array.from({ length: 24 }, (_, hour) => (
                      <th scope="col" key={hour}>
                        {hour % 3 === 0 ? String(hour).padStart(2, "0") : ""}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {WEEKDAYS.map((name, i) => (
                    <tr key={name}>
                      <th scope="row">{name.slice(0, 3)}</th>
                      {cells
                        .filter((c) => c.weekday === i + 1)
                        .map((c) => (
                          <td
                            key={c.hour}
                            className={`shade-${shade(c.responses, max)}`}
                            title={`${name} ${hourRange(c.hour)}: ${c.responses} responses · CSAT ${formatPercent(c.csat.value)} (n=${c.csat.n}) · NPS ${formatNps(c.nps.value)} (n=${c.nps.n})`}
                          />
                        ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small heatmap-legend">
              Fewer <span className="shade-1" /> <span className="shade-2" /> <span className="shade-3" />{" "}
              <span className="shade-4" /> <span className="shade-5" /> more responses (busiest hour: {max}). Hover a
              square for its scores.
            </p>
          </section>

          <section className="card">
            <h2>Scores by day of the week</h2>
            <BarChart
              title="CSAT %"
              domain={[0, 100]}
              format={(v) => `${Math.round(v)}%`}
              points={byWeekday.map((d) => ({
                label: weekdayName(d.weekday).slice(0, 3),
                value: d.csat.value,
                title: `${weekdayName(d.weekday)}: CSAT ${formatPercent(d.csat.value)} from ${d.csat.n} answers`,
              }))}
            />
            <BarChart
              title="NPS"
              domain={[-100, 100]}
              format={(v) => formatNps(v)}
              points={byWeekday.map((d) => ({
                label: weekdayName(d.weekday).slice(0, 3),
                value: d.nps.value,
                title: `${weekdayName(d.weekday)}: NPS ${formatNps(d.nps.value)} from ${d.nps.n} answers`,
              }))}
            />
          </section>

          <section className="card">
            <h2>Scores by hour</h2>
            <BarChart
              title="CSAT %"
              domain={[0, 100]}
              format={(v) => `${Math.round(v)}%`}
              points={byHour.map((h) => ({
                label: hourLabel(h.hour),
                value: h.csat.value,
                title: `${hourRange(h.hour)}: CSAT ${formatPercent(h.csat.value)} from ${h.csat.n} answers`,
              }))}
            />
            <BarChart
              title="NPS"
              domain={[-100, 100]}
              format={(v) => formatNps(v)}
              points={byHour.map((h) => ({
                label: hourLabel(h.hour),
                value: h.nps.value,
                title: `${hourRange(h.hour)}: NPS ${formatNps(h.nps.value)} from ${h.nps.n} answers`,
              }))}
            />
            <details>
              <summary>Show as a table</summary>
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Day or hour</th>
                    <th scope="col" className="num">
                      Responses
                    </th>
                    <th scope="col" className="num">
                      CSAT
                    </th>
                    <th scope="col" className="num">
                      NPS
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ...byWeekday.map((d) => ({ key: `d${d.weekday}`, label: weekdayName(d.weekday), ...d })),
                    ...byHour.map((h) => ({ key: `h${h.hour}`, label: hourRange(h.hour), ...h })),
                  ].map((r) => (
                    <tr key={r.key}>
                      <td>{r.label}</td>
                      <td className="num">{r.responses}</td>
                      <td className="num">
                        {formatPercent(r.csat.value)} <span className="muted">(n={r.csat.n})</span>
                        {r.csat.smallSample && r.csat.n > 0 ? <span className="badge warning">small</span> : null}
                      </td>
                      <td className="num">
                        {formatNps(r.nps.value)} <span className="muted">(n={r.nps.n})</span>
                        {r.nps.smallSample && r.nps.n > 0 ? <span className="badge warning">small</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </section>
        </>
      )}
    </>
  );
}
