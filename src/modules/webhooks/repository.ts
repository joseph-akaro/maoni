import { getDb, type Db } from "@/lib/db";

// Records a webhook event id. Returns false when it was already processed.
// ON CONFLICT DO NOTHING (skipDuplicates) keeps the surrounding transaction usable,
// and a concurrent duplicate waits on the unique index until the first commits.
export async function markProcessed(source: string, eventId: string, db: Db = getDb()): Promise<boolean> {
  const result = await db.processedWebhook.createMany({ data: [{ source, eventId }], skipDuplicates: true });
  return result.count === 1;
}
