import { z } from "zod";
import { VISIT_OUTCOMES } from "@/lib/field-visits/visits";

/** Request schemas for /api/v1/field-visits (server-authoritative; the screen checks the same fields). */

export const REASON_MIN = 3;
const MAX_ACCURACY_M = 100_000;

export const geoSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(MAX_ACCURACY_M).optional(),
}).strict();

const optionalText = (max: number) => z.string().trim().max(max).optional().transform((value) => (value ? value : undefined));

export const visitListSchema = z.object({
  date: z.iso.date().optional(),
  view: z.enum(["mine", "team"]).default("mine"),
});
export type VisitListQuery = z.infer<typeof visitListSchema>;

export const checkInSchema = z.object({
  clientName: z.string().trim().min(2, "Enter the client.").max(160),
  siteName: z.string().trim().min(2, "Enter the site.").max(160),
  siteAddress: optionalText(300),
  purpose: z.string().trim().min(REASON_MIN, "Enter the purpose of the visit.").max(300),
  notes: optionalText(1000),
  geo: geoSchema,
}).strict();
export type CheckIn = z.infer<typeof checkInSchema>;

export const checkOutSchema = z.object({
  version: z.number().int().min(1),
  outcome: z.enum(VISIT_OUTCOMES),
  notes: optionalText(1000),
  geo: geoSchema,
}).strict();
export type CheckOut = z.infer<typeof checkOutSchema>;

export const reasonActionSchema = z.object({
  version: z.number().int().min(1),
  reason: z.string().trim().min(REASON_MIN, "Enter a reason of at least 3 characters.").max(500),
}).strict();

export const verifySchema = z.object({
  version: z.number().int().min(1),
  reason: optionalText(500),
}).strict();
