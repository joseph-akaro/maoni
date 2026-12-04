import "server-only";
import { PrismaNeon } from "@prisma/adapter-neon";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";
import { getConfig } from "@/lib/config";

// Only repositories (src/modules/**/repository.ts) may import this module.
// An ESLint rule enforces it (CLAUDE.md section 4, rule 3).

export type Db = PrismaClient | Prisma.TransactionClient;

const globalForDb = globalThis as unknown as { sikiaDb?: PrismaClient };

function createClient(): PrismaClient {
  // Pooled Neon URL at runtime; the direct URL is used only by migrations.
  const adapter = new PrismaNeon({ connectionString: getConfig().DATABASE_URL });
  return new PrismaClient({ adapter });
}

export function getDb(): PrismaClient {
  globalForDb.sikiaDb ??= createClient();
  return globalForDb.sikiaDb;
}

// Tests inject a client backed by an in-process Postgres (PGlite).
export function setDbForTests(client: PrismaClient): void {
  globalForDb.sikiaDb = client;
}
