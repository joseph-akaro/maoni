import "server-only";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { requireAdmin, type Principal } from "@/lib/tenancy";
import { transaction } from "@/lib/transaction";
import { AUDIT_ACTIONS, record } from "@/modules/audit/service";
import { maskPii } from "./pii";
import * as repo from "./repository";
import { monthStart } from "./service";

// Held-aside responses (BR-13): suspicious submissions are excluded from results
// and usage until an admin releases them (they then count, and are billed, in the
// month they arrived) or deletes them for good. Both are audited.

export const MAX_HELD_ASIDE = 200;

export type HeldAsideResponse = {
  id: string;
  source: "KIOSK" | "PUBLIC_LINK";
  surveyName: string;
  locationName: string;
  deviceName: string | null;
  occurredAt: Date;
  receivedAt: Date;
  answers: { question: string; value: string }[];
};

export async function listHeldAside(principal: Principal): Promise<{ responses: HeldAsideResponse[]; total: number }> {
  requireAdmin(principal);
  const [rows, total] = await Promise.all([
    repo.listSuspect(principal.organizationId, MAX_HELD_ASIDE),
    repo.countSuspect(principal.organizationId),
  ]);
  return {
    total,
    responses: rows.map((r) => ({
      id: r.id,
      source: r.source,
      surveyName: r.survey.name,
      locationName: r.location.name,
      deviceName: r.device?.name ?? null,
      occurredAt: r.occurredAt,
      receivedAt: r.receivedAt,
      answers: [...r.answers]
        .sort((a, b) => a.question.position - b.question.position)
        .map((a) => ({ question: a.question.text, value: answerText(a) })),
    })),
  };
}

function answerText(a: {
  numberValue: number | null;
  textValue: string | null;
  piiFlag: boolean;
  optionIds: string[];
  question: { options: { id: string; label: string }[] };
}): string {
  if (a.numberValue !== null) return String(a.numberValue);
  if (a.textValue !== null) return a.piiFlag ? maskPii(a.textValue) : a.textValue;
  const labels = new Map(a.question.options.map((o) => [o.id, o.label]));
  return a.optionIds.map((id) => labels.get(id) ?? "").filter(Boolean).join("; ");
}

const responseIdSchema = z.object({ responseId: z.uuid() });

export async function releaseHeldAside(principal: Principal, input: unknown): Promise<void> {
  requireAdmin(principal);
  const { responseId } = responseIdSchema.parse(input);
  const orgId = principal.organizationId;
  await transaction(async (tx) => {
    const response = await repo.findSuspect(orgId, responseId, tx);
    // A concurrent release or delete also lands here: counted at most once.
    if (!response || !(await repo.markAccepted(orgId, responseId, tx))) {
      throw new AppError("NOT_FOUND", "Held-aside response not found");
    }
    await repo.incrementUsage(orgId, monthStart(response.receivedAt), tx);
    await record(
      {
        organizationId: orgId,
        actorType: "user",
        actorId: principal.userId,
        action: AUDIT_ACTIONS.RESPONSE_RELEASED,
        targetType: "response",
        targetId: responseId,
      },
      tx,
    );
  });
}

export async function deleteHeldAside(principal: Principal, input: unknown): Promise<void> {
  requireAdmin(principal);
  const { responseId } = responseIdSchema.parse(input);
  const orgId = principal.organizationId;
  await transaction(async (tx) => {
    if (!(await repo.deleteSuspect(orgId, responseId, tx))) {
      throw new AppError("NOT_FOUND", "Held-aside response not found");
    }
    await record(
      {
        organizationId: orgId,
        actorType: "user",
        actorId: principal.userId,
        action: AUDIT_ACTIONS.RESPONSE_DELETED,
        targetType: "response",
        targetId: responseId,
        metadata: { status: "SUSPECT" },
      },
      tx,
    );
  });
}
