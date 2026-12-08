"use server";

import { revealAnswer } from "@/modules/analytics/comments";
import { runAction } from "../_lib/action";

export type RevealState = { status: "idle" | "ok" | "error"; message?: string; text?: string };

// Returns the full text to this admin only; nothing is stored in the page.
export async function revealAction(_: RevealState, form: FormData): Promise<RevealState> {
  let text: string | undefined;
  const result = await runAction(async (p) => {
    text = await revealAnswer(p, { answerId: form.get("answerId") });
  }, "Revealed and recorded");
  return result.status === "ok" && text !== undefined ? { ...result, text } : result;
}
