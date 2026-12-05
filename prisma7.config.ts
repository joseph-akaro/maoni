import "dotenv/config";
import { defineConfig } from "prisma/config";

// Migrations run over the direct (non-pooled) Neon connection, DATABASE_URL_UNPOOLED
// as written by `neon deploy` / `neon env pull`.
// The runtime client uses the pooled DATABASE_URL via the Neon adapter (src/lib/db.ts).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env["DATABASE_URL_UNPOOLED"] ?? process.env["DATABASE_URL"],
  },
});
