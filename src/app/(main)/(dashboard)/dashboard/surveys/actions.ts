"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as surveys from "@/modules/surveys/service";
import { runAction, type ActionState } from "../_lib/action";

export async function createSurveyAction(_: ActionState, form: FormData): Promise<ActionState> {
  let surveyId: string | undefined;
  const result = await runAction(async (p) => {
    surveyId = (await surveys.createSurvey(p, { name: form.get("name") })).id;
  }, "Survey created");
  if (result.status === "ok" && surveyId) redirect(`/dashboard/surveys/${surveyId}`);
  return result;
}

export async function renameSurveyAction(_: ActionState, form: FormData): Promise<ActionState> {
  const surveyId = form.get("surveyId");
  const result = await runAction((p) => surveys.renameSurvey(p, { surveyId, name: form.get("name") }), "Renamed");
  revalidatePath(`/dashboard/surveys/${String(surveyId)}`);
  return result;
}

// Called directly from the builder (not a form), with the question list as data.
export async function saveDraftAction(surveyId: string, questions: unknown): Promise<ActionState> {
  const result = await runAction((p) => surveys.saveDraft(p, { surveyId, questions }), "Draft saved");
  revalidatePath(`/dashboard/surveys/${surveyId}`);
  return result;
}

export async function publishSurveyAction(surveyId: string): Promise<ActionState> {
  let version = 0;
  const result = await runAction(async (p) => {
    version = (await surveys.publishSurvey(p, { surveyId })).versionNumber;
  });
  revalidatePath(`/dashboard/surveys/${surveyId}`);
  revalidatePath("/dashboard/surveys");
  return result.status === "ok" ? { status: "ok", message: `Published as version ${version}` } : result;
}

export async function archiveSurveyAction(surveyId: string): Promise<ActionState> {
  const result = await runAction((p) => surveys.archiveSurvey(p, { surveyId }), "Archived");
  revalidatePath(`/dashboard/surveys/${surveyId}`);
  revalidatePath("/dashboard/surveys");
  return result;
}
