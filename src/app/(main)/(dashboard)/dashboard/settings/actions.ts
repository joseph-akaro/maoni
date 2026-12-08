"use server";

import { revalidatePath } from "next/cache";
import { setFreeTextEnabled, setMinSampleSize } from "@/modules/organizations/service";
import { runAction, type ActionState } from "../_lib/action";

export async function setFreeTextAction(_: ActionState, form: FormData): Promise<ActionState> {
  const enabled = form.get("enabled") === "on";
  const result = await runAction((p) => setFreeTextEnabled(p, { enabled }), enabled ? "Free text is on" : "Free text is off");
  revalidatePath("/dashboard/settings");
  return result;
}

export async function setMinSampleAction(_: ActionState, form: FormData): Promise<ActionState> {
  const result = await runAction((p) => setMinSampleSize(p, { minSampleSize: form.get("minSampleSize") }));
  revalidatePath("/dashboard/settings");
  return result;
}
