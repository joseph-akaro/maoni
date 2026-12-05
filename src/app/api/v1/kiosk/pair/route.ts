import type { NextRequest } from "next/server";
import { AppError } from "@/lib/errors";
import { jsonError } from "@/lib/http";
import { pairDevice } from "@/modules/kiosk/service";

export const dynamic = "force-dynamic";

// POST /api/v1/kiosk/pair: exchange a single-use pairing code for a device token.
// The token is returned once and never again.
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const body: unknown = await request.json().catch(() => {
      throw new AppError("VALIDATION_FAILED", "Request body must be JSON");
    });
    const result = await pairDevice(body);
    return Response.json(result, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
