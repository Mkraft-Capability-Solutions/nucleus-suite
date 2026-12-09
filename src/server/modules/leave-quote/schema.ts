import { z } from "zod";

/** The most days one request may debit (mirrors the submit form's limit). */
export const MAX_REQUEST_DAYS = 60;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");

/** GET /api/v1/leave/quote query: the span a person is about to request, for themselves or someone they act for. */
export const leaveQuoteQuerySchema = z.object({
  employeeId: z.string().uuid(),
  leaveType: z.string().trim().min(1).max(20),
  startsOn: isoDate,
  endsOn: isoDate,
  halfDaySession: z.enum(["first_half", "second_half"]).optional(),
  /** The days the applicant intends to debit (SCR-030 manual quantity), in half-day steps; omitted = the calendar count. */
  days: z.coerce.number().positive().max(MAX_REQUEST_DAYS).multipleOf(0.5).optional(),
});

export type LeaveQuoteQuery = z.infer<typeof leaveQuoteQuerySchema>;

/** GET /api/v1/leave/quote/holidays query: whose holidays, from which day (the person's own today). */
export const upcomingHolidaysQuerySchema = z.object({
  employeeId: z.string().uuid(),
  from: isoDate,
});

export type UpcomingHolidaysQuery = z.infer<typeof upcomingHolidaysQuerySchema>;
