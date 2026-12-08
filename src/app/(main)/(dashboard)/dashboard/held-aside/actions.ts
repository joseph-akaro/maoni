"use server";

import { revalidatePath } from "next/cache";
import { deleteHeldAside, releaseHeldAside } from "@/modules/responses/review";
import { runAction, type ActionState } from "../_lib/action";

const PATH = "/dashboard/held-aside";

export async function releaseAction(_: ActionState, form: FormData): Promise<ActionState> {
  const result = await runAction((p) => releaseHeldAside(p, { responseId: form.get("responseId") }), "Released");
  revalidatePath(PATH);
  return result;
}

export async function deleteAction(_: ActionState, form: FormData): Promise<ActionState> {
  const result = await runAction((p) => deleteHeldAside(p, { responseId: form.get("responseId") }), "Deleted");
  revalidatePath(PATH);
  return result;
}
