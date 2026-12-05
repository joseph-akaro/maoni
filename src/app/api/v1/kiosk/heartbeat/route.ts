import type { NextRequest } from "next/server";
import { jsonError, readJson } from "@/lib/http";
import { authenticateDevice, recordHeartbeat } from "@/modules/kiosk/service";

export const dynamic = "force-dynamic";

// POST /api/v1/kiosk/heartbeat: last seen, queue depth and app version.
export async function POST(request: NextRequest): Promise<Response> {
  try {
    const device = await authenticateDevice(request.headers.get("authorization"));
    const result = await recordHeartbeat(device, await readJson(request));
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
