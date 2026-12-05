import Link from "next/link";
import { notFound } from "next/navigation";
import { AppError } from "@/lib/errors";
import { getCurrentOrganization } from "@/modules/organizations/service";
import { getSurvey } from "@/modules/surveys/service";
import { ActionForm } from "../../_components/ActionForm";
import { loadPrincipal } from "../../_lib/principal";
import { renameSurveyAction } from "../actions";
import { SurveyBuilder, type BuilderQuestion } from "./SurveyBuilder";

export const dynamic = "force-dynamic";

export default async function SurveyPage({ params }: { params: Promise<{ surveyId: string }> }) {
  const { surveyId } = await params;
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;

  let survey;
  try {
    survey = await getSurvey(principal, { surveyId });
  } catch (error) {
    // Bad ids and other tenants' ids look the same: not found.
    if (error instanceof AppError || (error instanceof Error && error.name === "ZodError")) notFound();
    throw error;
  }
  const organization = await getCurrentOrganization(principal);
  const isAdmin = principal.role === "ADMIN";

  const questions: BuilderQuestion[] = survey.latest.questions.map((q) => ({
    type: q.type,
    text: q.text,
    required: q.required,
    options: q.options.map((o) => o.label),
    maxLength: q.maxLength ?? 280,
  }));

  return (
    <>
      <p>
        <Link href="/dashboard/surveys">← Surveys</Link>
      </p>
      <h1>{survey.name}</h1>
      <p className="muted">
        {survey.status === "ARCHIVED"
          ? "Archived. Devices stop showing it."
          : survey.publishedVersion
            ? `Live: version ${survey.publishedVersion}.${survey.hasDraft ? ` Editing version ${survey.latest.number} (not live until published).` : ""}`
            : "Not published yet. Devices can only show a published survey."}
      </p>

      {isAdmin && survey.status !== "ARCHIVED" && (
        <div className="card">
          <ActionForm action={renameSurveyAction} submitLabel="Rename" variant="secondary">
            <input type="hidden" name="surveyId" value={survey.id} />
            <input className="input" name="name" defaultValue={survey.name} required maxLength={120} aria-label="Survey name" />
          </ActionForm>
        </div>
      )}

      <SurveyBuilder
        surveyId={survey.id}
        initialQuestions={questions}
        editable={isAdmin && survey.status !== "ARCHIVED"}
        hasUnpublishedDraft={survey.hasDraft}
        freeTextEnabled={organization.freeTextEnabled}
      />
    </>
  );
}
