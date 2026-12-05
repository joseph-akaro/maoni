import "server-only";
import type { OrganizationRecord } from "@/modules/organizations/types";
import * as repo from "./repository";
import { resolveBranding, type ResolvedBranding } from "./resolve";

export async function getResolvedBranding(organization: OrganizationRecord): Promise<ResolvedBranding> {
  return resolveBranding(organization, await repo.findForOrganization(organization.id));
}
