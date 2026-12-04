import "server-only";
import { pingDatabase } from "./repository";

export type HealthReport = {
  status: "ok" | "degraded";
  checks: { app: "ok"; database: "ok" | "unavailable" };
  time: string;
};

export async function checkHealth(): Promise<HealthReport> {
  let database: HealthReport["checks"]["database"] = "ok";
  try {
    await pingDatabase();
  } catch {
    database = "unavailable";
  }
  return {
    status: database === "ok" ? "ok" : "degraded",
    checks: { app: "ok", database },
    time: new Date().toISOString(),
  };
}
