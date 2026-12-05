import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { POST } from "@/app/api/webhooks/clerk/route";
import { handleClerkEvent } from "@/modules/webhooks/service";
import { createTestDb } from "../helpers/db";

let db: PrismaClient;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
});

afterAll(async () => {
  await close();
});

beforeEach(async () => {
  await db.auditLog.deleteMany();
  await db.processedWebhook.deleteMany();
  await db.organization.deleteMany();
});

const orgCreated = (id: string, name = "Acme Clinic") => ({ type: "organization.created", data: { id, name } });
const membership = (type: string, orgId: string, userId: string, role = "org:member") => ({
  type,
  data: { role, organization: { id: orgId, name: "Acme Clinic" }, public_user_data: { user_id: userId } },
});

describe("Clerk webhook service", () => {
  it("sign-up creates the organisation once and audits it", async () => {
    expect(await handleClerkEvent("evt_1", orgCreated("org_1"))).toBe("processed");
    expect(await db.organization.count({ where: { clerkOrgId: "org_1" } })).toBe(1);
    expect(await db.auditLog.count({ where: { action: "organization.created" } })).toBe(1);
  });

  it("a duplicate delivery of the same event is ignored", async () => {
    await handleClerkEvent("evt_dup", orgCreated("org_dup"));
    expect(await handleClerkEvent("evt_dup", orgCreated("org_dup", "Renamed"))).toBe("duplicate");
    const org = await db.organization.findUniqueOrThrow({ where: { clerkOrgId: "org_dup" } });
    expect(org.name).toBe("Acme Clinic");
    expect(await db.auditLog.count()).toBe(1);
  });

  it("concurrent duplicate deliveries still create one organisation", async () => {
    const results = await Promise.all([
      handleClerkEvent("evt_race", orgCreated("org_race")),
      handleClerkEvent("evt_race", orgCreated("org_race")),
    ]);
    expect(results.sort()).toEqual(["duplicate", "processed"]);
    expect(await db.organization.count({ where: { clerkOrgId: "org_race" } })).toBe(1);
  });

  it("organisation and membership events arriving together both succeed and create one organisation", async () => {
    // What Clerk does on sign-up: two different events for the same new org, back to back.
    const results = await Promise.all([
      handleClerkEvent("evt_pair_org", orgCreated("org_pair")),
      handleClerkEvent("evt_pair_mem", membership("organizationMembership.created", "org_pair", "user_p", "org:admin")),
    ]);
    expect(results).toEqual(["processed", "processed"]);
    const org = await db.organization.findUniqueOrThrow({ where: { clerkOrgId: "org_pair" }, include: { members: true } });
    expect(org.members).toMatchObject([{ clerkUserId: "user_p", role: "ADMIN" }]);
    expect(await db.auditLog.count({ where: { action: "organization.created" } })).toBe(1);
  });

  it("a membership event that arrives first creates the organisation and member", async () => {
    await handleClerkEvent("evt_m1", membership("organizationMembership.created", "org_m", "user_1", "org:admin"));
    await handleClerkEvent("evt_o1", orgCreated("org_m"));
    const org = await db.organization.findUniqueOrThrow({ where: { clerkOrgId: "org_m" }, include: { members: true } });
    expect(org.members).toMatchObject([{ clerkUserId: "user_1", role: "ADMIN" }]);
    expect(await db.auditLog.count({ where: { action: "organization.created" } })).toBe(1);
  });

  it("membership role updates and removal are synced, and removal clears location access", async () => {
    await handleClerkEvent("evt_a", orgCreated("org_r"));
    await handleClerkEvent("evt_b", membership("organizationMembership.created", "org_r", "user_2"));
    const org = await db.organization.findUniqueOrThrow({ where: { clerkOrgId: "org_r" } });
    const loc = await db.location.create({ data: { organizationId: org.id, name: "Main" } });
    await db.memberLocation.create({ data: { organizationId: org.id, clerkUserId: "user_2", locationId: loc.id } });

    await handleClerkEvent("evt_c", membership("organizationMembership.updated", "org_r", "user_2", "org:admin"));
    expect((await db.organizationMember.findFirstOrThrow({ where: { clerkUserId: "user_2" } })).role).toBe("ADMIN");

    await handleClerkEvent("evt_d", membership("organizationMembership.deleted", "org_r", "user_2"));
    expect(await db.organizationMember.count({ where: { clerkUserId: "user_2" } })).toBe(0);
    expect(await db.memberLocation.count({ where: { clerkUserId: "user_2" } })).toBe(0);
  });

  it("organisation deletion in Clerk suspends instead of deleting data", async () => {
    await handleClerkEvent("evt_x", orgCreated("org_del"));
    await handleClerkEvent("evt_y", { type: "organization.deleted", data: { id: "org_del" } });
    const org = await db.organization.findUniqueOrThrow({ where: { clerkOrgId: "org_del" } });
    expect(org.status).toBe("SUSPENDED");
  });

  it("unhandled event types are ignored without being recorded", async () => {
    expect(await handleClerkEvent("evt_u", { type: "user.created", data: {} })).toBe("ignored");
    expect(await db.processedWebhook.count()).toBe(0);
  });

  it("a malformed handled event fails and is not marked processed, so Clerk can retry", async () => {
    await expect(handleClerkEvent("evt_bad", { type: "organization.created", data: { id: "" } })).rejects.toThrow();
    expect(await db.processedWebhook.count()).toBe(0);
  });
});

function signedRequest(body: string, opts: { id?: string; secret?: string } = {}) {
  const id = opts.id ?? "msg_test_1";
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const secret = opts.secret ?? process.env["CLERK_WEBHOOK_SECRET"] ?? "";
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const signature = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest("base64");
  return new NextRequest("http://localhost/api/webhooks/clerk", {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${signature}`,
    },
  });
}

describe("POST /api/webhooks/clerk", () => {
  const body = JSON.stringify({ object: "event", type: "organization.created", data: { id: "org_http", name: "Http Org" } });

  it("rejects a bad signature with the standard error shape", async () => {
    const res = await POST(signedRequest(body, { secret: "whsec_d3Jvbmctc2VjcmV0LXdyb25nLXNlY3JldA==" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: { code: "INVALID_SIGNATURE", message: expect.any(String) } });
    expect(await db.organization.count()).toBe(0);
  });

  it("accepts a valid signature once and ignores the redelivery", async () => {
    const first = await POST(signedRequest(body, { id: "msg_http" }));
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ outcome: "processed" });

    const second = await POST(signedRequest(body, { id: "msg_http" }));
    expect(await second.json()).toMatchObject({ outcome: "duplicate" });
    expect(await db.organization.count({ where: { clerkOrgId: "org_http" } })).toBe(1);
  });
});
