import { z } from "zod";
import { requirePrincipal } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { exportResponses } from "@/modules/analytics/export";

// CSV download for the Results filter (BR-11). A file download, not a dashboard
// API: same session, filter and scope as the Results page. Kept off .csv paths so
// the Clerk proxy still runs on it.

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  try {
    const principal = await requirePrincipal();
    const params = Object.fromEntries(
      [...new URL(request.url).searchParams].filter(([key, value]) =>
        ["surveyId", "locationId", "deviceId", "source", "from", "to"].includes(key) && value !== "",
      ),
    );
    const result = await exportResponses(principal, params);
    log.info("Responses exported", { organizationId: principal.organizationId, rows: result.rows });
    return new Response(result.csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof AppError) return new Response(error.message, { status: error.status, headers: plain });
    if (error instanceof z.ZodError) return new Response("The filter is invalid", { status: 422, headers: plain });
    throw error;
  }
}

const plain = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };
