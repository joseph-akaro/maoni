import "server-only";
import { AppError } from "@/lib/errors";
import { requireAdmin, requireLocationAccess, type Principal } from "@/lib/tenancy";
import * as repo from "./repository";
import { createLocationSchema, locationIdSchema, renameLocationSchema } from "./schemas";

// Locations are built out in phase 1. Phase 0 ships the tenant-safe core so the
// tenancy matrix has real reads and writes to exercise.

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
  const removed = await repo.remove(principal.organizationId, locationId);
  if (!removed) throw new AppError("NOT_FOUND", "Location not found");
}
