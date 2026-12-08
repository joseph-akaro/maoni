import "server-only";
import { z } from "zod";
import { AppError, type ErrorCode } from "@/lib/errors";
import { transaction } from "@/lib/transaction";
import type { DevicePrincipal } from "@/modules/devices/types";
import { getActiveOrganization } from "@/modules/organizations/service";
import { SCALE } from "@/modules/surveys/types";
import { containsPii } from "./pii";
import * as repo from "./repository";
import type { IngestionVersion, NewAnswer } from "./repository";
import { batchInputSchema, responseInputSchema, type AnswerInput } from "./schemas";

// Response ingestion (BR-04, BR-06, BR-08, BR-09, BR-18; CLAUDE.md sections 5 and 6).
// - A repeated idempotency key never creates a second response or counts twice.
// - A response and its answers are written in one transaction with the usage count.
// - Answers are checked against the version the respondent actually saw, and stay
//   linked to it. A replaced version is still accepted for VERSION_GRACE_DAYS, so
//   a kiosk that was offline when a new version went out does not lose its queue.

export const VERSION_GRACE_DAYS = 7;
const DAY_MS = 86_400_000;
// The device clock is trusted only within these bounds; otherwise the server time is used.
const MAX_CLOCK_AHEAD_MS = 5 * 60_000;
const MAX_OCCURRED_AGE_MS = 30 * DAY_MS;
const DEFAULT_TEXT_MAX = 280;

export type SubmitResult = { result: "created" | "duplicate"; responseId: string };

export type BatchItemResult =
  | { index: number; idempotencyKey: string | null; result: "created" | "duplicate"; responseId: string }
  | {
      index: number;
      idempotencyKey: string | null;
      result: "rejected";
      error: { code: ErrorCode; message: string; details?: unknown };
    };

type Context = { device: DevicePrincipal; freeTextEnabled: boolean; now: Date; versions: Map<string, IngestionVersion | null> };

async function contextFor(device: DevicePrincipal, now: Date): Promise<Context> {
  const organization = await getActiveOrganization(device.organizationId);
  return { device, freeTextEnabled: organization.freeTextEnabled, now, versions: new Map() };
}

export async function submitKioskResponse(device: DevicePrincipal, input: unknown, now = new Date()): Promise<SubmitResult> {
  return submitOne(await contextFor(device, now), input);
}

// Each item is handled on its own, in order, so a duplicate key inside the same
// batch comes back as "duplicate". Only invalid items are "rejected" (the kiosk
// may drop those); any other failure fails the whole request so the kiosk keeps
// its queue and retries, and items already saved then come back as "duplicate".
export async function submitKioskBatch(device: DevicePrincipal, input: unknown, now = new Date()): Promise<BatchItemResult[]> {
  const { responses } = batchInputSchema.parse(input);
  const context = await contextFor(device, now);
  const results: BatchItemResult[] = [];
  for (const [index, item] of responses.entries()) {
    const idempotencyKey = keyOf(item);
    try {
      results.push({ index, idempotencyKey, ...(await submitOne(context, item)) });
    } catch (error) {
      if (!(error instanceof AppError) || error.code !== "VALIDATION_FAILED") throw error;
      const rejected = { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) };
      results.push({ index, idempotencyKey, result: "rejected", error: rejected });
    }
  }
  return results;
}

function keyOf(item: unknown): string | null {
  const parsed = z.object({ idempotencyKey: z.string().max(100) }).safeParse(item);
  return parsed.success ? parsed.data.idempotencyKey : null;
}

async function submitOne(context: Context, input: unknown): Promise<SubmitResult> {
  const parsed = responseInputSchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION_FAILED", "Response is invalid", z.flattenError(parsed.error));
  const response = parsed.data;
  const { device, now } = context;

  // A retry of something already saved is a duplicate even if it would no longer
  // pass the checks below (for example, its version is now past the grace period).
  const existing = await repo.findIdByKey(device.organizationId, response.idempotencyKey);
  if (existing) return { result: "duplicate", responseId: existing };

  const version = await versionFor(context, response.surveyVersionId);
  if (!version) throw new AppError("VALIDATION_FAILED", "Unknown survey version for this device");
  if (version.replacedAt && now.getTime() - version.replacedAt.getTime() > VERSION_GRACE_DAYS * DAY_MS) {
    throw new AppError("VALIDATION_FAILED", "This survey version was replaced too long ago");
  }
  const answers = checkAnswers(version, response.answers, context.freeTextEnabled);

  const responseId = await transaction(async (tx) => {
    const id = await repo.insertResponse(
      device.organizationId,
      {
        surveyId: device.surveyId,
        surveyVersionId: version.id,
        locationId: device.locationId,
        deviceId: device.deviceId,
        source: "KIOSK",
        status: "ACCEPTED",
        idempotencyKey: response.idempotencyKey,
        occurredAt: boundedOccurredAt(new Date(response.occurredAt), now),
        receivedAt: now,
      },
      answers,
      tx,
    );
    // Usage counts accepted responses only, once per response.
    if (id) await repo.incrementUsage(device.organizationId, monthStart(now), tx);
    return id;
  });
  if (responseId) return { result: "created", responseId };

  // A concurrent request with the same key won the insert.
  const winner = await repo.findIdByKey(device.organizationId, response.idempotencyKey);
  if (!winner) throw new Error("Idempotency key conflict without a stored response");
  return { result: "duplicate", responseId: winner };
}

async function versionFor(context: Context, versionId: string): Promise<IngestionVersion | null> {
  if (!context.versions.has(versionId)) {
    const { organizationId, surveyId } = context.device;
    context.versions.set(versionId, await repo.findPublishedVersion(organizationId, surveyId, versionId));
  }
  return context.versions.get(versionId) ?? null;
}

type AnswerProblem = { questionId: string; message: string };

export function checkAnswers(version: IngestionVersion, input: readonly AnswerInput[], freeTextEnabled: boolean): NewAnswer[] {
  const questions = new Map(version.questions.map((q) => [q.id, q]));
  const problems: AnswerProblem[] = [];
  const answered = new Set<string>();
  const answers: NewAnswer[] = [];

  for (const { questionId, value } of input) {
    const question = questions.get(questionId);
    if (!question) {
      problems.push({ questionId, message: "Not a question in this survey version" });
      continue;
    }
    if (answered.has(questionId)) {
      problems.push({ questionId, message: "Answered more than once" });
      continue;
    }
    answered.add(questionId);
    const blank: NewAnswer = { questionId, numberValue: null, textValue: null, optionIds: [], piiFlag: false };

    switch (question.type) {
      case "SMILEY":
      case "RATING":
      case "NPS": {
        const { min, max } = SCALE[question.type];
        if (typeof value !== "number" || value < min || value > max) {
          problems.push({ questionId, message: `Must be a whole number from ${min} to ${max}` });
        } else {
          answers.push({ ...blank, numberValue: value });
        }
        break;
      }
      case "SINGLE_CHOICE":
      case "MULTIPLE_CHOICE": {
        const ids = Array.isArray(value) ? value : null;
        const single = question.type === "SINGLE_CHOICE";
        if (
          !ids ||
          ids.length === 0 ||
          (single && ids.length !== 1) ||
          new Set(ids).size !== ids.length ||
          ids.some((id) => !question.optionIds.includes(id))
        ) {
          problems.push({ questionId, message: single ? "Must be one of the question's options" : "Must be some of the question's options" });
        } else {
          answers.push({ ...blank, optionIds: ids });
        }
        break;
      }
      case "TEXT": {
        if (typeof value !== "string") {
          problems.push({ questionId, message: "Must be text" });
          break;
        }
        const text = value.trim();
        // Free text switched off for the organisation: never stored (BR-09).
        if (!freeTextEnabled || text === "") break;
        if (text.length > (question.maxLength ?? DEFAULT_TEXT_MAX)) {
          problems.push({ questionId, message: "Text is too long" });
        } else {
          answers.push({ ...blank, textValue: text, piiFlag: containsPii(text) });
        }
        break;
      }
    }
  }

  for (const question of version.questions) {
    if (question.required && !answered.has(question.id)) problems.push({ questionId: question.id, message: "Required" });
  }
  if (problems.length > 0) throw new AppError("VALIDATION_FAILED", "Some answers are invalid", { answers: problems });
  if (answers.length === 0) throw new AppError("VALIDATION_FAILED", "A response needs at least one answer");
  return answers;
}

function boundedOccurredAt(occurredAt: Date, now: Date): Date {
  const delta = now.getTime() - occurredAt.getTime();
  return delta < -MAX_CLOCK_AHEAD_MS || delta > MAX_OCCURRED_AGE_MS ? now : occurredAt;
}

export function monthStart(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
}
