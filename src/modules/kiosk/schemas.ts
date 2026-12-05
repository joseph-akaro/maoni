import { z } from "zod";

export const pairRequestSchema = z.object({ code: z.string().trim().min(1).max(20) });

export const heartbeatInputSchema = z.object({
  queueDepth: z.number().int().min(0).max(1_000_000),
  appVersion: z.string().trim().min(1).max(40).optional(),
});
