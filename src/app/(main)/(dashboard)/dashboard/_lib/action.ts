import "server-only";
import { z } from "zod";
import { requirePrincipal } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import type { Principal } from "@/lib/tenancy";

// Server actions call services through this: it builds the Principal, and turns
// expected failures into a message for the form instead of an error page.

export type ActionState = { status: "idle" | "ok" | "error"; message?: string };

export const IDLE: ActionState = { status: "idle" };

export async function runAction(fn: (principal: Principal) => Promise<unknown>, okMessage = "Saved"): Promise<ActionState> {
  try {
    await fn(await requirePrincipal());
    return { status: "ok", message: okMessage };
  } catch (error) {
    if (error instanceof AppError) return { status: "error", message: error.message };
    if (error instanceof z.ZodError) return { status: "error", message: error.issues[0]?.message ?? "Check your input" };
    log.error("Dashboard action failed", { reason: error instanceof Error ? error.message : String(error) });
    return { status: "error", message: "Something went wrong. Try again." };
  }
}
