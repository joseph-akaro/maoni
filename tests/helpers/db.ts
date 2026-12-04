import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PrismaPGlite } from "pglite-prisma-adapter";
import { PrismaClient } from "@/generated/prisma/client";
import { setDbForTests } from "@/lib/db";

// An in-process Postgres with every committed migration applied, in order.
// Proves the migrations themselves as well as the code under test.
export async function createTestDb(): Promise<{ db: PrismaClient; close: () => Promise<void> }> {
  const pg = new PGlite();
  const dir = join(process.cwd(), "prisma", "migrations");
  const migrations = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const name of migrations) {
    await pg.exec(readFileSync(join(dir, name, "migration.sql"), "utf8"));
  }
  const db = new PrismaClient({ adapter: new PrismaPGlite(pg) });
  setDbForTests(db);
  return {
    db,
    close: async () => {
      await db.$disconnect();
      await pg.close();
    },
  };
}
