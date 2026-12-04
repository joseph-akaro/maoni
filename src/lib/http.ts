import "server-only";
import { z } from "zod";
import { AppError, errorBody } from "@/lib/errors";
import { log } from "@/lib/log";

// Helpers for the ingestion-plane REST routes (kiosk, public, webhooks, health).

export function jsonError(error: unknown): Response {
  if (error instanceof AppError) {
    return Response.json(errorBody(error.code, error.message, error.details), { status: error.status });
  }
  if (error instanceof z.ZodError) {
    return Response.json(errorBody("VALIDATION_FAILED", "Request is invalid", z.flattenError(error)), { status: 422 });
  }
  log.error("Unhandled API error", { error: error instanceof Error ? error.message : String(error) });
  return Response.json(errorBody("INTERNAL", "Something went wrong"), { status: 500 });
}
