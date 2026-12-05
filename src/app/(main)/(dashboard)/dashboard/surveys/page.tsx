import Link from "next/link";
import { listSurveys } from "@/modules/surveys/service";
import { ActionForm } from "../_components/ActionForm";
import { loadPrincipal } from "../_lib/principal";
import { createSurveyAction } from "./actions";

export const dynamic = "force-dynamic";

const STATUS_LABEL = { DRAFT: "Draft", PUBLISHED: "Published", ARCHIVED: "Archived" } as const;

export default async function SurveysPage() {
  const loaded = await loadPrincipal();
  if ("blocked" in loaded) return loaded.blocked;
  const { principal } = loaded;
  const surveys = await listSurveys(principal);

  return (
    <>
      <h1>Surveys</h1>
      {principal.role === "ADMIN" && (
        <div className="card">
          <h2>New survey</h2>
          <ActionForm action={createSurveyAction} submitLabel="Create survey">
            <input className="input" name="name" placeholder="e.g. Patient experience" required maxLength={120} aria-label="Survey name" />
          </ActionForm>
        </div>
      )}
      <div className="card">
        {surveys.length === 0 ? (
          <p className="muted">No surveys yet.</p>
        ) : (
          <ul className="list">
            {surveys.map((survey) => (
              <li key={survey.id} className="list-row">
                <Link href={`/dashboard/surveys/${survey.id}`}>{survey.name}</Link>
                <span className={`badge ${survey.status.toLowerCase()}`}>{STATUS_LABEL[survey.status]}</span>
                <span className="muted">
                  {survey.publishedVersion ? `Live: version ${survey.publishedVersion}` : "Not published yet"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
