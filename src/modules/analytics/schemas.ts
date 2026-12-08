import { z } from "zod";

const isoDate = z.iso.date();

// Dashboard filters, from the URL (BR-10, BR-35). Dates are calendar days in the
// reporting time zone; "to" is inclusive.
export const resultsFilterSchema = z
  .object({
    surveyId: z.uuid().optional(),
    locationId: z.uuid().optional(),
    deviceId: z.uuid().optional(),
    source: z.enum(["KIOSK", "PUBLIC_LINK"]).optional(),
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  .refine((f) => !f.from || !f.to || f.from <= f.to, { message: "The start date must be before the end date" });

// How the Results trend is grouped (BR-31). Absent: chosen from the range length.
export const TREND_UNITS = ["day", "week", "month"] as const;
export const trendUnitSchema = z.object({ unit: z.enum(TREND_UNITS).optional() });

export type ResultsFilterInput = z.infer<typeof resultsFilterSchema>;

export const MAX_RANGE_DAYS = 366;
export const DEFAULT_RANGE_DAYS = 30;
