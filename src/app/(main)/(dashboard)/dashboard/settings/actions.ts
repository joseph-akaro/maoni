"use server";

import { revalidatePath } from "next/cache";
import { setFreeTextEnabled } from "@/modules/organizations/service";
import { runAction, type ActionState } from "../_lib/action";

export async function setFreeTextAction(_: ActionState, form: FormData): Promise<ActionState> {
  const enabled = form.get("enabled") === "on";
  const result = await runAction((p) => setFreeTextEnabled(p, { enabled }), enabled ? "Free text is on" : "Free text is off");
  revalidatePath("/dashboard/settings");
  return result;
}
