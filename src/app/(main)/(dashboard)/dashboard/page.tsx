import Link from "next/link";
import { getCurrentOrganization } from "@/modules/organizations/service";
import { listLocations } from "@/modules/locations/service";
import { listSurveys } from "@/modules/surveys/service";
import { loadPrincipal } from "./_lib/principal";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;

  const [organization, locations, surveys] = await Promise.all([
    getCurrentOrganization(principal),
    listLocations(principal),
    listSurveys(principal),
  ]);
  const live = surveys.filter((s) => s.status === "PUBLISHED").length;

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
    </>
  );
}
