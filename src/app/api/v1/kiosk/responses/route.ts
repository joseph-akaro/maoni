import type { NextRequest } from "next/server";
import { jsonError, readJson } from "@/lib/http";
import { authenticateDevice } from "@/modules/kiosk/service";
import { submitKioskResponse } from "@/modules/responses/service";

export const dynamic = "force-dynamic";

// POST /api/v1/kiosk/responses: one completed response.
// 201 created, 200 duplicate (same idempotency key), 422 invalid.
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const device = await authenticateDevice(request.headers.get("authorization"));
    const result = await submitKioskResponse(device, await readJson(request));
    return Response.json(result, { status: result.result === "created" ? 201 : 200, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
