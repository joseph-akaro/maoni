import "server-only";
import { z } from "zod";

// Every environment variable is validated here (CLAUDE.md section 11).
// Validation is lazy so `next build` does not need production secrets, and
// `instrumentation.ts` calls `getConfig()` at server start to fail fast.

const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  DATABASE_URL_UNPOOLED: z.url({ protocol: /^postgres(ql)?$/ }).optional(),
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().regex(/^pk_(test|live)_/, "must be a Clerk publishable key"),
  CLERK_SECRET_KEY: z.string().regex(/^sk_(test|live)_/, "must be a Clerk secret key"),
  CLERK_WEBHOOK_SECRET: z.string().startsWith("whsec_", "must be a Clerk webhook signing secret"),
  DEVICE_TOKEN_HMAC_KEY: z
    .string()
    .refine((v) => Buffer.from(v, "base64").length >= 32, "must be at least 32 random bytes, base64-encoded"),
  APP_URL: z.url(),
});

export type AppConfig = z.infer<typeof configSchema>;

let cached: AppConfig | undefined;

export function parseConfig(env: Record<string, string | undefined>): AppConfig {
  const result = configSchema.safeParse(env);
  if (!result.success) {
    // List variable names and reasons only, never values.
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}

export function getConfig(): AppConfig {
  cached ??= parseConfig(process.env);
  return cached;
}
