import "server-only";
import type { TxHandle } from "@/lib/transaction";
import { requireAdmin, type Principal } from "@/lib/tenancy";
import * as repo from "./repository";

// Sensitive actions only (CLAUDE.md section 7): plan changes, tenant suspension,
// branding disablement, device revocation, response deletion and release of
// held-aside responses (which makes them count and bill), masked-text reveals,
// plus organisation lifecycle events from Clerk.
export const AUDIT_ACTIONS = {
  ORGANIZATION_CREATED: "organization.created",
  ORGANIZATION_DELETED_IN_CLERK: "organization.deleted_in_clerk",
  PLAN_CHANGED: "organization.plan_changed",
  TENANT_SUSPENDED: "organization.suspended",
  BRANDING_DISABLED: "branding.disabled",
  DEVICE_REVOKED: "device.revoked",
  RESPONSE_RELEASED: "response.released",
  RESPONSE_DELETED: "response.deleted",
  MASKED_TEXT_REVEALED: "answer.masked_text_revealed",
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export function record(entry: Omit<repo.AuditEntryInput, "action"> & { action: AuditAction }, tx?: TxHandle) {
  return repo.insert(entry, tx);
}

export async function listAuditLog(principal: Principal, limit = 100) {
  requireAdmin(principal);
  return repo.listForOrganization(principal.organizationId, Math.min(Math.max(limit, 1), 500));
}
