import type { NextRequest } from "next/server";
import { jsonError } from "@/lib/http";
import { authenticateDevice, getKioskSurvey } from "@/modules/kiosk/service";

export const dynamic = "force-dynamic";

// GET /api/v1/kiosk/survey: the device's published survey with resolved branding.
// Supports If-None-Match so an unchanged survey costs a 304 and no body.
export async function GET(request: NextRequest): Promise<Response> {
  try {
    const device = await authenticateDevice(request.headers.get("authorization"));
    const { body, etag } = await getKioskSurvey(device);
    const headers = { etag, "cache-control": "private, no-cache" };
    if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
    return Response.json(body, { headers });
  } catch (error) {
    return jsonError(error);
  }
}
