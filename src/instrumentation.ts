// Runs once when the server starts: fail fast on a bad environment (CLAUDE.md section 11).
export async function register(): Promise<void> {
  if (process.env["NEXT_RUNTIME"] === "nodejs") {
    const { getConfig } = await import("@/lib/config");
    getConfig();
  }
}
