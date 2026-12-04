import "server-only";
import { transaction } from "@/lib/transaction";
import { roleFromClerk } from "@/lib/tenancy";
import { AUDIT_ACTIONS, record as recordAudit } from "@/modules/audit/service";
import * as orgRepo from "@/modules/organizations/repository";
import * as webhookRepo from "./repository";
import { clerkEventSchema, HANDLED_EVENT_TYPES } from "./schemas";

export type WebhookOutcome = "processed" | "duplicate" | "ignored";

const SOURCE = "clerk";

// Called after the signature has been verified on the raw body.
// Dedup and handling share one transaction, so a failed handler leaves no
// "processed" marker and Clerk's retry is handled normally.
export async function handleClerkEvent(eventId: string, rawEvent: { type: string; data: unknown }): Promise<WebhookOutcome> {
  if (!HANDLED_EVENT_TYPES.has(rawEvent.type)) return "ignored";
  const event = clerkEventSchema.parse(rawEvent);

  return transaction(async (tx) => {
    const fresh = await webhookRepo.markProcessed(SOURCE, eventId, tx);
    if (!fresh) return "duplicate";

    switch (event.type) {
      case "organization.created":
      case "organization.updated": {
        const { organization, created } = await orgRepo.upsertFromClerk(
          { clerkOrgId: event.data.id, name: event.data.name },
          tx,
        );
        if (created) {
          await recordAudit(
            {
              organizationId: organization.id,
              actorType: "system",
              actorId: "clerk",
              action: AUDIT_ACTIONS.ORGANIZATION_CREATED,
              targetType: "organization",
              targetId: organization.id,
            },
            tx,
          );
        }
        return "processed";
      }
      case "organization.deleted": {
        // Never hard-delete tenant data from a webhook: suspend and record it.
        const organization = await orgRepo.findByClerkOrgId(event.data.id, tx);
        if (organization) {
          await orgRepo.setStatus(organization.id, "SUSPENDED", tx);
          await recordAudit(
            {
              organizationId: organization.id,
              actorType: "system",
              actorId: "clerk",
              action: AUDIT_ACTIONS.ORGANIZATION_DELETED_IN_CLERK,
              targetType: "organization",
              targetId: organization.id,
            },
            tx,
          );
        }
        return "processed";
      }
      case "organizationMembership.created":
      case "organizationMembership.updated":
      case "organizationMembership.deleted": {
        // Membership events can arrive before organization.created, so upsert the org first.
        const { organization, created } = await orgRepo.upsertFromClerk(
          { clerkOrgId: event.data.organization.id, name: event.data.organization.name },
          tx,
        );
        if (created) {
          await recordAudit(
            {
              organizationId: organization.id,
              actorType: "system",
              actorId: "clerk",
              action: AUDIT_ACTIONS.ORGANIZATION_CREATED,
              targetType: "organization",
              targetId: organization.id,
            },
            tx,
          );
        }
        const clerkUserId = event.data.public_user_data.user_id;
        if (event.type === "organizationMembership.deleted") {
          await orgRepo.removeMember(organization.id, clerkUserId, tx);
        } else {
          await orgRepo.upsertMember(organization.id, { clerkUserId, role: roleFromClerk(event.data.role) }, tx);
        }
        return "processed";
      }
    }
  });
}
