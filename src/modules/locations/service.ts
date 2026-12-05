import "server-only";
import { AppError } from "@/lib/errors";
import { requireAdmin, requireLocationAccess, type Principal } from "@/lib/tenancy";
import { transaction } from "@/lib/transaction";
import { listMembers } from "@/modules/organizations/service";
import * as repo from "./repository";
import { createLocationSchema, locationIdSchema, renameLocationSchema, setMemberLocationsSchema } from "./schemas";

// Locations (BR-02): admins manage them and decide which locations each member
// may see. Admins always see every location.

export function listLocations(principal: Principal) {
  return principal.locationScope.kind === "all"
    ? repo.list(principal.organizationId)
    : repo.list(principal.organizationId, { locationIds: principal.locationScope.locationIds });
}

export async function getLocation(principal: Principal, input: unknown) {
  const { locationId } = locationIdSchema.parse(input);
  requireLocationAccess(principal, locationId);
  const location = await repo.findById(principal.organizationId, locationId);
  if (!location) throw new AppError("NOT_FOUND", "Location not found");
  return location;
}

export async function createLocation(principal: Principal, input: unknown) {
  requireAdmin(principal);
  const { name } = createLocationSchema.parse(input);
  return repo.create(principal.organizationId, { name });
}

export async function renameLocation(principal: Principal, input: unknown) {
  requireAdmin(principal);
  const { locationId, name } = renameLocationSchema.parse(input);
  const location = await repo.rename(principal.organizationId, locationId, name);
  if (!location) throw new AppError("NOT_FOUND", "Location not found");
  return location;
}

export async function deleteLocation(principal: Principal, input: unknown) {
  requireAdmin(principal);
  const { locationId } = locationIdSchema.parse(input);
  if (await repo.hasCollectedData(principal.organizationId, locationId)) {
    throw new AppError("CONFLICT", "This location has devices or responses, so it can't be deleted");
  }
  const removed = await repo.remove(principal.organizationId, locationId);
  if (!removed) throw new AppError("NOT_FOUND", "Location not found");
}

export type MemberAccess = { clerkUserId: string; role: "ADMIN" | "MEMBER"; locationIds: string[] };

export async function listMemberAccess(principal: Principal): Promise<MemberAccess[]> {
  requireAdmin(principal);
  const [members, assignments] = await Promise.all([
    listMembers(principal),
    repo.listAssignments(principal.organizationId),
  ]);
  return members.map((m) => ({
    clerkUserId: m.clerkUserId,
    role: m.role,
    locationIds: assignments.filter((a) => a.clerkUserId === m.clerkUserId).map((a) => a.locationId),
  }));
}

export async function setMemberLocations(principal: Principal, input: unknown): Promise<void> {
  requireAdmin(principal);
  const { clerkUserId, locationIds } = setMemberLocationsSchema.parse(input);
  const orgId = principal.organizationId;
  const member = (await listMembers(principal)).find((m) => m.clerkUserId === clerkUserId);
  if (!member) throw new AppError("NOT_FOUND", "Member not found");
  if (member.role === "ADMIN") throw new AppError("CONFLICT", "Admins already see every location");
  const unique = [...new Set(locationIds)];
  const owned = await repo.list(orgId, { locationIds: unique });
  if (owned.length !== unique.length) throw new AppError("NOT_FOUND", "Location not found");
  await transaction((tx) => repo.replaceMemberLocations(orgId, clerkUserId, unique, tx));
}
