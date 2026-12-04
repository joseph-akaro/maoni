import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Raw Prisma access is allowed only in repositories and the db/transaction libs
// (CLAUDE.md section 4, tenancy rule 3). Type-only imports are allowed elsewhere.
const prismaImportBan = {
  "@typescript-eslint/no-restricted-imports": [
    "error",
    {
      paths: [
        { name: "@/lib/db", message: "Database access belongs in src/modules/**/repository.ts.", allowTypeImports: true },
        { name: "@prisma/client", message: "Use the generated client via a repository.", allowTypeImports: true },
        { name: "@prisma/adapter-neon", message: "Only src/lib/db.ts creates the client." },
      ],
      patterns: [
        {
          group: ["@/generated/prisma", "@/generated/prisma/*", "!@/generated/prisma/enums"],
          message: "Database access belongs in src/modules/**/repository.ts.",
          allowTypeImports: true,
        },
      ],
    },
  ],
};

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "src/generated/**", "coverage/**"]),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/ban-ts-comment": "error",
      ...prismaImportBan,
    },
  },
  {
    files: ["src/modules/**/repository.ts", "src/lib/db.ts", "src/lib/transaction.ts", "tests/**", "prisma7.config.ts"],
    rules: { "@typescript-eslint/no-restricted-imports": "off" },
  },
]);
