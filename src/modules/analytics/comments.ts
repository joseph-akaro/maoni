import "server-only";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { requireAdmin, type Principal } from "@/lib/tenancy";
import { AUDIT_ACTIONS, record } from "@/modules/audit/service";
import { maskPii } from "@/modules/responses/pii";
import * as repo from "./repository";
import { resolveFilter, scopeFor, type ResultsFilter } from "./service";

// Reading written answers (BR-09). Answers with likely personal details were
// flagged at ingestion and are shown masked to everyone. Only admins can reveal
// one, and every reveal is written to the audit log before the text is returned.

export const MAX_COMMENTS = 200;

export type WrittenAnswer = {
  id: string;
  text: string; // masked when flagged
  masked: boolean;
  question: string;
  surveyName: string;
  versionNumber: number;
  locationName: string;
  occurredAt: Date;
};

export type WrittenAnswers = { filter: ResultsFilter; answers: WrittenAnswer[]; more: boolean };

export async function listWrittenAnswers(principal: Principal, input: unknown, now: Date = new Date()): Promise<WrittenAnswers> {
  const { filter } = await resolveFilter(principal, input, now);
  const rows = await repo.listWrittenAnswers(scopeFor(principal, filter, filter.from, filter.to), MAX_COMMENTS + 1);
  return {
    filter,
    more: rows.length > MAX_COMMENTS,
    answers: rows.slice(0, MAX_COMMENTS).map((a) => ({
      id: a.id,
      text: a.piiFlag ? maskPii(a.textValue ?? "") : (a.textValue ?? ""),
      masked: a.piiFlag,
      question: a.question.text,
      surveyName: a.question.version.survey.name,
      versionNumber: a.question.version.number,
      locationName: a.response.location.name,
      occurredAt: a.response.occurredAt,
    })),
  };
}

const revealSchema = z.object({ answerId: z.uuid() });

export async function revealAnswer(principal: Principal, input: unknown): Promise<string> {
  requireAdmin(principal);
  const { answerId } = revealSchema.parse(input);
  const answer = await repo.findWrittenAnswer(principal.organizationId, answerId);
  if (!answer?.textValue) throw new AppError("NOT_FOUND", "Answer not found");
  if (!answer.piiFlag) return answer.textValue;
  // Recorded first: if the record cannot be written, nothing is revealed.
  await record({
    organizationId: principal.organizationId,
    actorType: "user",
    actorId: principal.userId,
    action: AUDIT_ACTIONS.MASKED_TEXT_REVEALED,
    targetType: "answer",
    targetId: answer.id,
    metadata: { responseId: answer.responseId },
  });
  return answer.textValue;
}
