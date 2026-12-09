import { z } from "zod";
import { operationalResources } from "@/lib/operational-catalog";
import type { Field } from "@/lib/workflow-catalog";

/**
 * Request contracts for the travel & expense desk, shared by the screens (client validation) and
 * the server (authoritative validation) so the two can never disagree. Vocabularies are read from the
 * operational catalog that owns the stored records, so a category or transport mode is stated once.
 */

function optionsOf(resource: "travel" | "expenses", name: string): [string, ...string[]] {
  const field = operationalResources[resource].fields.find((candidate: Field) => candidate.name === name);
  const options = (field?.options ?? []).map(String);
  if (options.length === 0) throw new Error(`The ${resource}.${name} vocabulary is empty.`);
  return options as [string, ...string[]];
}

function maxOf(resource: "travel" | "expenses", name: string): number {
  const field = operationalResources[resource].fields.find((candidate: Field) => candidate.name === name);
  return field?.max ?? Number.MAX_SAFE_INTEGER;
}

export const TRAVEL_REQUEST_TYPES = optionsOf("travel", "requestType");
export const TRAVEL_TRANSPORT_MODES = optionsOf("travel", "transport");
export const CLAIM_CATEGORIES = optionsOf("expenses", "category");

/** Largest amount one record may carry, as the stored record's own field bound states it. */
export const TRAVEL_AMOUNT_MAX_MINOR = maxOf("travel", "estimatedCostMinor");
export const CLAIM_AMOUNT_MAX_MINOR = maxOf("expenses", "amountMinor");
export const CLAIM_LINES_MAX = 50;

const isoDate = z.iso.date();
const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const PHONE_PATTERN = /^\+?[0-9][0-9 ()-]{5,24}$/;
const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const travelInputSchema = z.object({
  /** Filing on someone else's behalf needs the tenant-wide write permission; omitted = the caller. */
  employeeId: z.guid().optional(),
  requestType: z.enum(TRAVEL_REQUEST_TYPES),
  purpose: text(3, 500),
  origin: text(2, 120),
  destination: text(2, 120),
  startDate: isoDate,
  endDate: isoDate,
  transport: z.enum(TRAVEL_TRANSPORT_MODES),
  accommodation: text(2, 200).optional(),
  estimatedCostMinor: z.number().int().min(1).max(TRAVEL_AMOUNT_MAX_MINOR),
  advanceMinor: z.number().int().min(0).max(TRAVEL_AMOUNT_MAX_MINOR),
  contactPhone: z.string().trim().regex(PHONE_PATTERN),
  /** Submit straight to the manager (default) or keep as a draft. */
  submit: z.boolean().default(true),
}).strict().superRefine((value, context) => {
  if (value.endDate < value.startDate) context.addIssue({ code: "custom", path: ["endDate"], message: "END_BEFORE_START" });
  if (value.advanceMinor > value.estimatedCostMinor) context.addIssue({ code: "custom", path: ["advanceMinor"], message: "ADVANCE_EXCEEDS_ESTIMATE" });
});
export type TravelInput = z.input<typeof travelInputSchema>;

export const claimLineSchema = z.object({
  expenseDate: isoDate,
  category: z.enum(CLAIM_CATEGORIES),
  amountMinor: z.number().int().min(1).max(CLAIM_AMOUNT_MAX_MINOR),
  description: text(3, 500),
  billNumber: text(1, 60).optional(),
  vendor: text(1, 120).optional(),
  vendorGstin: z.string().trim().toUpperCase().regex(GSTIN_PATTERN).optional(),
  receiptDocumentId: z.guid().optional(),
  /** Why an over-limit line should still be paid (required when the tenant flags rather than blocks). */
  justification: text(1, 500).optional(),
}).strict();
export type ClaimLineInput = z.input<typeof claimLineSchema>;

export const claimInputSchema = z.object({
  employeeId: z.guid().optional(),
  /** An approved trip the claim settles against; omitted = a standalone reimbursement. */
  travelId: z.guid().optional(),
  title: text(3, 200),
  lines: z.array(claimLineSchema).min(1).max(CLAIM_LINES_MAX),
  submit: z.boolean().default(true),
}).strict();
export type ClaimInput = z.input<typeof claimInputSchema>;

export const deskActionSchema = z.object({
  reason: text(3, 1000).optional(),
  /** Finance may pass less than claimed, never more. */
  approvedAmountMinor: z.number().int().min(0).optional(),
  paymentReference: text(3, 120).optional(),
  /** Payroll period (YYYY-MM) a reimbursement or advance recovery is posted to. */
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
}).strict();
export type DeskActionInput = z.infer<typeof deskActionSchema>;

/** Desk list views: the caller's own records, their approval queue, or the tenant-wide finance register. */
export const DESK_VIEWS = ["mine", "approvals", "finance"] as const;
export type DeskView = (typeof DESK_VIEWS)[number];
