import type { NextRequest } from "next/server";
import { jsonError, readJson } from "@/lib/http";
import { authenticateDevice } from "@/modules/kiosk/service";
import { submitKioskBatch } from "@/modules/responses/service";

export const dynamic = "force-dynamic";

// POST /api/v1/kiosk/responses/batch: the offline queue, up to 50 at a time.
// 200 with one result per item: created, duplicate or rejected.
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const device = await authenticateDevice(request.headers.get("authorization"));
    const results = await submitKioskBatch(device, await readJson(request));
    return Response.json({ results }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
