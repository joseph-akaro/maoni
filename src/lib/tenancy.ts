import { AppError } from "@/lib/errors";

// The Principal is built once per request at the auth boundary (src/lib/auth.ts)
// and passed to every service call. organizationId is always OUR id, never Clerk's.

export type Role = "ADMIN" | "MEMBER";

export type LocationScope = { kind: "all" } | { kind: "some"; locationIds: readonly string[] };

export type Principal = {
  userId: string;
  organizationId: string;
  role: Role;
  locationScope: LocationScope;
};

export function requireAdmin(principal: Principal): void {
  if (principal.role !== "ADMIN") {
    throw new AppError("FORBIDDEN", "Only organisation admins can do this");
  }
}

export function canAccessLocation(principal: Principal, locationId: string): boolean {
  return principal.locationScope.kind === "all" || principal.locationScope.locationIds.includes(locationId);
}

export function requireLocationAccess(principal: Principal, locationId: string): void {
  if (!canAccessLocation(principal, locationId)) {
    // Same message as not-found so members cannot probe for other locations.
    throw new AppError("NOT_FOUND", "Location not found");
  }
}

export function roleFromClerk(orgRole: string | null | undefined): Role {
  return orgRole === "org:admin" ? "ADMIN" : "MEMBER";
}
