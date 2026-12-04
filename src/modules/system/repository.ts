import { getDb, type Db } from "@/lib/db";

export async function pingDatabase(db: Db = getDb()): Promise<void> {
  await db.$queryRaw`SELECT 1`;
}
