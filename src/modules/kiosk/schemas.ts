import { z } from "zod";

export const pairRequestSchema = z.object({ code: z.string().trim().min(1).max(20) });
