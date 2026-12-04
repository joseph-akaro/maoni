import { checkHealth } from "@/modules/system/service";

export const dynamic = "force-dynamic";

// Reports app and database status without secrets or error detail.
export async function GET(): Promise<Response> {
  const report = await checkHealth();
  return Response.json(report, {
    status: report.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
