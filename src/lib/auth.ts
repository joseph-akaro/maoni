import "server-only";
import { auth } from "@clerk/nextjs/server";
import { AppError } from "@/lib/errors";
import { roleFromClerk, type Principal } from "@/lib/tenancy";
import { listMemberLocationIds } from "@/modules/locations/repository";
import { resolveTenant } from "@/modules/organizations/service";

// The authentication boundary for the management plane (dashboard).
// Clerk's organisation id is mapped to our organizationId here and nowhere else.
// The ingestion plane (kiosk, public links) never calls this.
export async function requirePrincipal(): Promise<Principal> {
  const { userId, orgId, orgRole } = await auth();
  if (!userId) throw new AppError("UNAUTHENTICATED", "Sign in to continue");
  if (!orgId) throw new AppError("NO_ORGANIZATION", "Select or create an organisation to continue");

  const organization = await resolveTenant(orgId);
  const role = roleFromClerk(orgRole);
  const locationScope =
    role === "ADMIN"
      ? ({ kind: "all" } as const)
      : ({ kind: "some", locationIds: await listMemberLocationIds(organization.id, userId) } as const);

  return { userId, organizationId: organization.id, role, locationScope };
}
