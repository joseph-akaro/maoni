import type { NextRequest } from "next/server";
import { jsonError, readJson } from "@/lib/http";
import { pairDevice } from "@/modules/kiosk/service";

export const dynamic = "force-dynamic";

// POST /api/v1/kiosk/pair: exchange a single-use pairing code for a device token.
// The token is returned once and never again.
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const result = await pairDevice(await readJson(request));
    return Response.json(result, { status: 201, headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
