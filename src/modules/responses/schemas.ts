import { z } from "zod";

// Wire format for a response submitted by a kiosk (CLAUDE.md section 6).
// Values are checked against the answered survey version in the service.

export const MAX_BATCH = 50;

export const answerInputSchema = z.object({
  questionId: z.uuid(),
  // A score for smiley/rating/NPS, text for a text question, option ids for choices.
  value: z.union([z.number().int(), z.string().max(2000), z.array(z.uuid()).max(12)]),
});

export const responseInputSchema = z.object({
  // Generated once per respondent on the device; repeats never create a second response.
  idempotencyKey: z.uuid(),
  surveyVersionId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }),
  answers: z.array(answerInputSchema).min(1).max(30),
});

export type AnswerInput = z.infer<typeof answerInputSchema>;
export type ResponseInput = z.infer<typeof responseInputSchema>;

// Items are parsed one by one in the service, so one malformed item is
// rejected on its own instead of failing the whole batch.
export const batchInputSchema = z.object({ responses: z.array(z.unknown()).min(1).max(MAX_BATCH) });
