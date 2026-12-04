import { describe, expect, it } from "vitest";
import { BRAND } from "@/lib/brand";
import { parseConfig } from "@/lib/config";
import { AppError, errorBody } from "@/lib/errors";
import { log } from "@/lib/log";
import { canAccessLocation, requireAdmin, roleFromClerk, type Principal } from "@/lib/tenancy";

const validEnv = {
  DATABASE_URL: "postgresql://u:p@host/db",
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_x",
  CLERK_SECRET_KEY: "sk_test_x",
  CLERK_WEBHOOK_SECRET: "whsec_x",
  DEVICE_TOKEN_HMAC_KEY: Buffer.alloc(32, 1).toString("base64"),
  APP_URL: "https://sikia.example",
};

describe("config", () => {
  it("accepts a complete environment", () => {
    expect(parseConfig(validEnv).APP_URL).toBe("https://sikia.example");
  });

  it("fails fast naming the bad variables without echoing values", () => {
    const secret = "sk_live_should_not_leak";
    const run = () => parseConfig({ ...validEnv, CLERK_SECRET_KEY: secret.replace("sk_", "xx_"), DEVICE_TOKEN_HMAC_KEY: "short" });
    expect(run).toThrow(/CLERK_SECRET_KEY/);
    expect(run).toThrow(/DEVICE_TOKEN_HMAC_KEY/);
    expect(run).not.toThrow(/should_not_leak/);
  });
});

describe("tenancy helpers", () => {
  const member: Principal = { userId: "u", organizationId: "o", role: "MEMBER", locationScope: { kind: "some", locationIds: ["l1"] } };

  it("maps Clerk roles to ours, defaulting to the least privilege", () => {
    expect(roleFromClerk("org:admin")).toBe("ADMIN");
    expect(roleFromClerk("org:member")).toBe("MEMBER");
    expect(roleFromClerk("org:something_else")).toBe("MEMBER");
    expect(roleFromClerk(null)).toBe("MEMBER");
  });

  it("scopes members to assigned locations", () => {
    expect(canAccessLocation(member, "l1")).toBe(true);
    expect(canAccessLocation(member, "l2")).toBe(false);
    expect(() => requireAdmin(member)).toThrow(AppError);
  });
});

describe("errors and logging", () => {
  it("uses the documented error shape", () => {
    expect(errorBody("NOT_FOUND", "Nope")).toEqual({ error: { code: "NOT_FOUND", message: "Nope" } });
    expect(new AppError("VALIDATION_FAILED", "x").status).toBe(422);
  });

  it("redacts sensitive keys in log context", () => {
    expect(log.redact({ deviceToken: "abc", nested: { email: "a@b.c", ok: 1 } })).toEqual({
      deviceToken: "[redacted]",
      nested: { email: "[redacted]", ok: 1 },
    });
  });
});

describe("brand config", () => {
  it("holds the platform identity in one place", () => {
    expect(BRAND).toMatchObject({ name: "Sikia", primary: "#C2410C", ink: "#111111" });
  });
});
