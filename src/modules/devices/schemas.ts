import { z } from "zod";

export const PAIRING_CODE_TTL_MINUTES = 15;

export const createDeviceSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80, "Name is too long"),
  locationId: z.uuid("Choose a location"),
  surveyId: z.uuid("Choose a survey"),
});
export const deviceIdSchema = z.object({ deviceId: z.uuid() });
