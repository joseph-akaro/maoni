import { z } from "zod";

// Only the fields we use are validated; Clerk sends more.

const organizationData = z.object({ id: z.string().min(1), name: z.string().min(1).max(200) });

export const clerkEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("organization.created"), data: organizationData }),
  z.object({ type: z.literal("organization.updated"), data: organizationData }),
  z.object({ type: z.literal("organization.deleted"), data: z.object({ id: z.string().min(1) }) }),
  ...(["organizationMembership.created", "organizationMembership.updated", "organizationMembership.deleted"] as const).map(
    (type) =>
      z.object({
        type: z.literal(type),
        data: z.object({
          role: z.string(),
          organization: organizationData,
          public_user_data: z.object({ user_id: z.string().min(1) }),
        }),
      }),
  ),
]);

export type ClerkEvent = z.infer<typeof clerkEventSchema>;

export const HANDLED_EVENT_TYPES: ReadonlySet<string> = new Set(clerkEventSchema.options.map((o) => o.shape.type.value));
