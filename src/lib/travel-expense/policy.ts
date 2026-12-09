import { z } from "zod";
import { compareMinor, percentOfMinor } from "./money";

/**
 * Travel & expense policy, configured per tenant at `tenant_settings.settings -> 'travel_expense_policy'`.
 * Nothing here invents a limit: when the tenant has not configured a category limit the claim line is
 * reported as "no limit configured", never as within or over a made-up figure. Receipt upload bounds
 * fall back to the platform's own bounds (`RECEIPT_PLATFORM_LIMITS`), which a tenant may only tighten.
 */

export const POLICY_SETTINGS_KEY = "travel_expense_policy";

/** Platform bounds for a receipt file: the document store's ceiling and the file types it can preview. */
export const RECEIPT_PLATFORM_LIMITS = {
  maxBytes: 10 * 1024 * 1024,
  mimeTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp"],
} as const;

export const policySchema = z.object({
  /** ISO 4217 currency the configured limits are expressed in. */
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Per-line ceiling in integer minor units, keyed by claim category. */
  categoryLimitsMinor: z.record(z.string(), z.number().int().min(0)).default({}),
  /** `block` refuses a line over its limit; `flag` lets it through with a mandatory justification. */
  limitEnforcement: z.enum(["block", "flag"]).default("flag"),
  /** A line at or above this amount must carry a receipt. Absent = every line needs one. */
  receiptRequiredAboveMinor: z.number().int().min(0).optional(),
  /** A travel advance may not exceed this share of the estimated trip cost. */
  advanceMaxPercent: z.number().min(0).max(100).optional(),
  receipts: z.object({
    maxBytes: z.number().int().min(1).optional(),
    mimeTypes: z.array(z.string().min(3).max(100)).min(1).optional(),
  }).optional(),
});
export type TravelExpensePolicy = z.infer<typeof policySchema>;

/** The configured policy, or null when the tenant has none (or it is malformed — reported, not guessed). */
export function parsePolicy(raw: unknown): TravelExpensePolicy | null {
  if (raw === null || raw === undefined) return null;
  const parsed = policySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Effective receipt bounds: the tenant's values, never looser than the platform's. */
export function receiptLimits(policy: TravelExpensePolicy | null): { maxBytes: number; mimeTypes: string[] } {
  const platform: readonly string[] = RECEIPT_PLATFORM_LIMITS.mimeTypes;
  const configured = policy?.receipts?.mimeTypes?.filter((type) => platform.includes(type)) ?? [];
  return {
    maxBytes: Math.min(policy?.receipts?.maxBytes ?? RECEIPT_PLATFORM_LIMITS.maxBytes, RECEIPT_PLATFORM_LIMITS.maxBytes),
    mimeTypes: configured.length > 0 ? configured : [...platform],
  };
}

export type LinePolicyIssue = "OVER_LIMIT" | "RECEIPT_REQUIRED" | "JUSTIFICATION_REQUIRED";

export type LinePolicyResult = {
  /** The category ceiling, or null when none is configured. */
  limitMinor: number | null;
  /** False when the policy's limits are in another currency than the claim: no limit is applied, none is invented. */
  comparable: boolean;
  overLimit: boolean;
  receiptRequired: boolean;
  /** Blocking issues: the line cannot be submitted as it stands. */
  issues: LinePolicyIssue[];
};

export type PolicyLine = { category: string; amountMinor: number; receiptDocumentId?: string | null; justification?: string | null };

/** Minimum length of the justification an over-limit line must carry when the tenant flags instead of blocks. */
export const JUSTIFICATION_MIN_LENGTH = 10;

export function evaluateLine(policy: TravelExpensePolicy | null, line: PolicyLine, claimCurrency: string): LinePolicyResult {
  const issues: LinePolicyIssue[] = [];
  const comparable = policy !== null && policy.currency === claimCurrency;
  const limit = comparable && Object.hasOwn(policy.categoryLimitsMinor, line.category) ? policy.categoryLimitsMinor[line.category] : null;
  const overLimit = limit !== null && compareMinor(line.amountMinor, limit) > 0;
  if (overLimit && policy?.limitEnforcement === "block") issues.push("OVER_LIMIT");
  if (overLimit && policy?.limitEnforcement !== "block" && (line.justification ?? "").trim().length < JUSTIFICATION_MIN_LENGTH) issues.push("JUSTIFICATION_REQUIRED");
  const threshold = comparable ? policy.receiptRequiredAboveMinor : undefined;
  const receiptRequired = threshold === undefined ? true : compareMinor(line.amountMinor, threshold) >= 0;
  if (receiptRequired && !line.receiptDocumentId) issues.push("RECEIPT_REQUIRED");
  return { limitMinor: limit, comparable, overLimit, receiptRequired, issues };
}

/** The largest advance the policy allows for an estimate (the estimate itself when no share is configured). */
export function advanceCeiling(policy: TravelExpensePolicy | null, estimatedCostMinor: number): number {
  const percent = policy?.advanceMaxPercent;
  return percent === undefined ? estimatedCostMinor : percentOfMinor(estimatedCostMinor, percent);
}
