import "dotenv/config";
import { defineConfig } from "prisma/config";

// Migrations run over the direct (non-pooled) Neon connection.
// The runtime client uses the pooled DATABASE_URL via the Neon adapter (src/lib/db.ts).
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env["DIRECT_URL"] ?? process.env["DATABASE_URL"],
  },
});
