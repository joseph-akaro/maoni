import { requirePrincipal } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { getCurrentOrganization } from "@/modules/organizations/service";
import { listLocations } from "@/modules/locations/service";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  let principal;
  try {
    principal = await requirePrincipal();
  } catch (error) {
    if (error instanceof AppError) {
      return (
        <div className="card">
          <h2>{error.code === "NO_ORGANIZATION" ? "Create your organisation" : "Almost there"}</h2>
          <p className="muted">{error.message}</p>
        </div>
      );
    }
    throw error;
  }

  const [organization, locations] = await Promise.all([getCurrentOrganization(principal), listLocations(principal)]);

  return (
    <>
      <h1>{organization.name}</h1>
      <div className="card">
        <p>
          Plan: <strong>{organization.plan.replace("_", " ").toLowerCase()}</strong> · Your role:{" "}
          <strong>{principal.role.toLowerCase()}</strong>
        </p>
        <p className="muted">
          {locations.length === 0
            ? "No locations yet. Location setup arrives in the next build phase."
            : `${locations.length} location(s) visible to you.`}
        </p>
      </div>
    </>
  );
}
