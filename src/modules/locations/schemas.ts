import { z } from "zod";

export const locationNameSchema = z.string().trim().min(1, "Name is required").max(120, "Name is too long");
export const createLocationSchema = z.object({ name: locationNameSchema });
export const renameLocationSchema = z.object({ locationId: z.uuid(), name: locationNameSchema });
export const locationIdSchema = z.object({ locationId: z.uuid() });
export const setMemberLocationsSchema = z.object({
  clerkUserId: z.string().trim().min(1).max(200),
  locationIds: z.array(z.uuid()).max(500),
});
