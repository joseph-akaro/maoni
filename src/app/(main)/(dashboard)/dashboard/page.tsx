import Link from "next/link";
import { change } from "@/modules/analytics/metrics";
import { getResults } from "@/modules/analytics/service";
import { listDevices } from "@/modules/devices/service";
import { getCurrentOrganization } from "@/modules/organizations/service";
import { listLocations } from "@/modules/locations/service";
import { listSurveys } from "@/modules/surveys/service";
import { loadPrincipal } from "./_lib/principal";
import { formatChange, formatNps, formatPercent, StatTile } from "./results/charts";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;

  const isAdmin = principal.role === "ADMIN";
  const [organization, locations, surveys, results, devices] = await Promise.all([
    getCurrentOrganization(principal),
    listLocations(principal),
    listSurveys(principal),
    getResults(principal, {}),
    isAdmin ? listDevices(principal) : Promise.resolve([]),
  ]);
  const live = surveys.filter((s) => s.status === "PUBLISHED").length;
  // Devices that need a look (CLAUDE.md section 8): silent, or holding unsent responses.
  const silent = devices.filter((d) => d.health === "silent").length;
  const backlogged = devices.filter((d) => d.status === "paired" && d.queueDepth > 0).length;
  const { previous } = results;
  const vsPrevious = (text: string | null) => (text ? `${text} vs the previous 30 days` : null);

  return (
    <>
      <h1>{organization.name}</h1>
      <div className="card">
        <p>
          Plan: <strong>{organization.plan.replace("_", " ").toLowerCase()}</strong> · Your role:{" "}
          <strong>{principal.role.toLowerCase()}</strong>
        </p>
        <p className="muted">
          <Link href="/dashboard/locations">
            {locations.length} location{locations.length === 1 ? "" : "s"}
          </Link>{" "}
          · <Link href="/dashboard/surveys">{surveys.length} survey{surveys.length === 1 ? "" : "s"}</Link> ({live} live)
        </p>
        {principal.role === "ADMIN" && (locations.length === 0 || live === 0) && (
          <p>
            Next step:{" "}
            {locations.length === 0 ? (
              <Link href="/dashboard/locations">add your first location</Link>
            ) : (
              <Link href="/dashboard/surveys">build and publish a survey</Link>
            )}
            .
          </p>
        )}
      </div>

      {isAdmin && silent + backlogged > 0 ? (
        <div className="card">
          <p>
            <span className="badge warning">Check devices</span>{" "}
            {silent > 0 ? `${silent} silent for over 30 minutes` : ""}
            {silent > 0 && backlogged > 0 ? " · " : ""}
            {backlogged > 0 ? `${backlogged} with responses waiting to send` : ""} ·{" "}
            <Link href="/dashboard/devices">see devices</Link>
          </p>
        </div>
      ) : null}

      <h2 className="section-title">Last 30 days</h2>
      <div className="stats">
        <StatTile
          label="Responses"
          value={String(results.counts.accepted)}
          n={results.counts.accepted}
          unit="respondents"
          change={vsPrevious(formatChange(change(results.counts.accepted, previous.responses), "responses"))}
        />
        <StatTile
          label="CSAT"
          value={formatPercent(results.csat.value)}
          n={results.csat.n}
          unit="answers"
          smallSample={results.csat.smallSample}
          minSample={results.minSample}
          change={vsPrevious(formatChange(change(results.csat.value, previous.csat.value), "points"))}
        />
        <StatTile
          label="NPS"
          value={formatNps(results.nps.value)}
          n={results.nps.n}
          unit="answers"
          smallSample={results.nps.smallSample}
          minSample={results.minSample}
          change={vsPrevious(formatChange(change(results.nps.value, previous.nps.value), "points"))}
        />
      </div>
      <p>
        <Link href="/dashboard/results">See all results</Link>
      </p>
    </>
  );
}
