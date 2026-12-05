import "server-only";
import { AppError } from "@/lib/errors";
import { requireAdmin, type Principal } from "@/lib/tenancy";
import { transaction, type TxHandle } from "@/lib/transaction";
import { getCurrentOrganization } from "@/modules/organizations/service";
import * as repo from "./repository";
import { createSurveySchema, renameSurveySchema, saveDraftSchema, surveyIdSchema, type QuestionInput } from "./schemas";
import type { SurveyRecord, VersionRecord } from "./types";

// Surveys (BR-03, BR-04). Admins build; everyone in the organisation can read.
// Editing always happens on a draft version; publishing freezes it, and the next
// edit opens a new draft numbered one higher.

export function listSurveys(principal: Principal) {
  return repo.list(principal.organizationId);
}

export type SurveyDetail = SurveyRecord & {
  latest: VersionRecord;
  hasDraft: boolean;
  publishedVersion: number | null;
};

export async function getSurvey(principal: Principal, input: unknown): Promise<SurveyDetail> {
  const { surveyId } = surveyIdSchema.parse(input);
  const survey = await requireSurvey(principal.organizationId, surveyId);
  const [latest, published] = await Promise.all([
    repo.findLatestVersion(principal.organizationId, surveyId),
    repo.findLatestPublishedVersion(principal.organizationId, surveyId),
  ]);
  if (!latest) throw new AppError("NOT_FOUND", "Survey not found");
  return { ...survey, latest, hasDraft: latest.publishedAt === null, publishedVersion: published?.number ?? null };
}

export async function createSurvey(principal: Principal, input: unknown): Promise<SurveyRecord> {
  requireAdmin(principal);
  const { name } = createSurveySchema.parse(input);
  return repo.create(principal.organizationId, name);
}

export async function renameSurvey(principal: Principal, input: unknown): Promise<void> {
  requireAdmin(principal);
  const { surveyId, name } = renameSurveySchema.parse(input);
  if (!(await repo.rename(principal.organizationId, surveyId, name))) throw new AppError("NOT_FOUND", "Survey not found");
}

export async function saveDraft(principal: Principal, input: unknown): Promise<VersionRecord> {
  requireAdmin(principal);
  const { surveyId, questions } = saveDraftSchema.parse(input);
  await requireFreeTextAllowed(principal, questions);
  const orgId = principal.organizationId;
  await transaction(async (tx) => {
    const survey = await requireSurvey(orgId, surveyId, tx);
    if (survey.status === "ARCHIVED") throw new AppError("CONFLICT", "Archived surveys cannot be edited");
    const draft = await openDraft(orgId, surveyId, tx);
    await repo.replaceDraftQuestions(orgId, draft.id, questions, tx);
  });
  // Read back after commit, outside the transaction, to keep it short.
  const saved = await repo.findLatestVersion(orgId, surveyId);
  if (!saved) throw new AppError("INTERNAL", "Draft disappeared");
  return saved;
}

export async function publishSurvey(principal: Principal, input: unknown): Promise<{ versionNumber: number }> {
  requireAdmin(principal);
  const { surveyId } = surveyIdSchema.parse(input);
  const orgId = principal.organizationId;
  // Read before the transaction: every query inside it must use tx.
  const { freeTextEnabled } = await getCurrentOrganization(principal);
  return transaction(async (tx) => {
    const survey = await requireSurvey(orgId, surveyId, tx);
    if (survey.status === "ARCHIVED") throw new AppError("CONFLICT", "Archived surveys cannot be published");
    const latest = await repo.findLatestVersion(orgId, surveyId, tx);
    if (!latest || latest.publishedAt !== null) {
      throw new AppError("CONFLICT", "There are no unpublished changes");
    }
    if (latest.questions.length === 0) {
      throw new AppError("VALIDATION_FAILED", "Add at least one question before publishing");
    }
    if (!freeTextEnabled && latest.questions.some((q) => q.type === "TEXT")) {
      throw new AppError("VALIDATION_FAILED", "Free-text questions are turned off for this organisation");
    }
    if (!(await repo.markPublished(orgId, latest.id, tx))) {
      throw new AppError("CONFLICT", "This version was already published");
    }
    await repo.setStatus(orgId, surveyId, "PUBLISHED", tx);
    return { versionNumber: latest.number };
  });
}

export async function archiveSurvey(principal: Principal, input: unknown): Promise<void> {
  requireAdmin(principal);
  const { surveyId } = surveyIdSchema.parse(input);
  if (!(await repo.setStatus(principal.organizationId, surveyId, "ARCHIVED"))) {
    throw new AppError("NOT_FOUND", "Survey not found");
  }
}

async function requireSurvey(organizationId: string, surveyId: string, tx?: TxHandle) {
  const survey = await repo.findById(organizationId, surveyId, tx);
  if (!survey) throw new AppError("NOT_FOUND", "Survey not found");
  return survey;
}

async function openDraft(organizationId: string, surveyId: string, tx: TxHandle) {
  const latest = await repo.findLatestVersion(organizationId, surveyId, tx);
  if (latest && latest.publishedAt === null) return latest;
  return repo.createDraftVersion(organizationId, surveyId, (latest?.number ?? 0) + 1, tx);
}

// Free text is off by default per organisation (BR-09).
async function requireFreeTextAllowed(principal: Principal, questions: readonly Pick<QuestionInput, "type">[]) {
  if (!questions.some((q) => q.type === "TEXT")) return;
  const organization = await getCurrentOrganization(principal);
  if (!organization.freeTextEnabled) {
    throw new AppError("VALIDATION_FAILED", "Free-text questions are turned off for this organisation");
  }
}

// Ingestion plane: the live version a device should show, or null if the survey
// is archived or has never been published. organizationId comes from the device.
export async function getLiveVersion(organizationId: string, surveyId: string) {
  const survey = await repo.findById(organizationId, surveyId);
  if (!survey || survey.status === "ARCHIVED") return null;
  const version = await repo.findLatestPublishedVersion(organizationId, surveyId);
  return version ? { survey, version } : null;
}
