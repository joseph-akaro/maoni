import { verifyWebhook } from "@clerk/nextjs/webhooks";
import type { NextRequest } from "next/server";
import { getConfig } from "@/lib/config";
import { AppError } from "@/lib/errors";
import { jsonError } from "@/lib/http";
import { log } from "@/lib/log";
import { handleClerkEvent } from "@/modules/webhooks/service";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<Response> {
  // Verify the Svix signature on the raw body before anything else.
  let event: Awaited<ReturnType<typeof verifyWebhook>>;
  try {
    event = await verifyWebhook(request, { signingSecret: getConfig().CLERK_WEBHOOK_SECRET });
  } catch {
    return jsonError(new AppError("INVALID_SIGNATURE", "Webhook signature could not be verified"));
  }

  // svix-id is part of the signed content, so it is a trustworthy dedup key.
  const eventId = request.headers.get("svix-id");
  if (!eventId) return jsonError(new AppError("INVALID_SIGNATURE", "Missing webhook id"));

  try {
    const outcome = await handleClerkEvent(eventId, { type: event.type, data: event.data });
    log.info("Clerk webhook handled", { eventType: event.type, outcome });
    return Response.json({ received: true, outcome });
  } catch (error) {
    log.error("Clerk webhook failed", {
      eventType: event.type,
      eventId,
      reason: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
    return jsonError(error);
  }
}
