import "server-only";
import { clerkClient } from "@clerk/nextjs/server";
import { log } from "@/lib/log";

// Display names for staff members (Clerk holds staff identities; we store only
// their Clerk user id). Falls back to the id if Clerk can't be reached.
export async function getUserLabels(userIds: readonly string[]): Promise<Map<string, string>> {
  const labels = new Map(userIds.map((id) => [id, id]));
  if (userIds.length === 0) return labels;
  try {
    const client = await clerkClient();
    const { data } = await client.users.getUserList({ userId: [...userIds], limit: Math.min(userIds.length, 500) });
    for (const user of data) {
      const name = [user.firstName, user.lastName].filter(Boolean).join(" ");
      labels.set(user.id, name || user.primaryEmailAddress?.emailAddress || user.id);
    }
  } catch (error) {
    log.warn("Could not load member names from Clerk", { reason: error instanceof Error ? error.message : String(error) });
  }
  return labels;
}
