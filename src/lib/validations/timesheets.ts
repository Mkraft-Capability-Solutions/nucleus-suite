import { z } from "zod";
import { BILLING_TYPES, DAY_MINUTES, DECISIONS, isMonday, MAX_WEEK_ROWS, MINUTE_STEP, WEEK_DAYS } from "@/lib/timesheets/week";

/** Request schemas for /api/v1/timesheets/week (server-authoritative; the screen previews the same rules). */

const monday = z.iso.date().refine(isMonday, "A week starts on a Monday.");

export const weekQuerySchema = z.object({
  weekStart: monday,
  view: z.enum(["mine", "team"]).default("mine"),
  status: z.enum(["submitted", "approved", "returned", "rejected", "draft"]).optional(),
});
export type WeekQuery = z.infer<typeof weekQuerySchema>;

const cellMinutes = z.number().int().min(0).max(DAY_MINUTES).refine((value) => value % MINUTE_STEP === 0, "Book time in quarter hours.");

export const weekRowSchema = z.object({
  projectId: z.guid("Choose a project."),
  task: z.string().trim().min(1, "Enter the task.").max(500),
  billing: z.enum(BILLING_TYPES),
  minutes: z.array(cellMinutes).length(WEEK_DAYS),
}).strict();

export const saveWeekSchema = z.object({
  weekStart: monday,
  rows: z.array(weekRowSchema).max(MAX_WEEK_ROWS),
  notes: z.string().trim().max(500).optional(),
  submit: z.boolean().default(false),
}).strict();
export type SaveWeek = z.infer<typeof saveWeekSchema>;

export const REASON_MIN = 3;

export const decideWeekSchema = z.object({
  weekStart: monday,
  employeeId: z.guid(),
  decision: z.enum(DECISIONS),
  reason: z.string().trim().max(1000).optional(),
}).strict().refine((value) => value.decision === "approve" || (value.reason ?? "").length >= REASON_MIN, {
  path: ["reason"],
  message: "Enter a reason of at least 3 characters.",
});
export type DecideWeek = z.infer<typeof decideWeekSchema>;
