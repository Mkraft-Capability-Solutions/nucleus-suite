import { DEFAULT_SANDWICH_RULE, SANDWICH_RULES, type SandwichRule } from "./rules";

/**
 * The leave-type rules shared by the leave quote and the submit check, read from the configuration the leave policy
 * register writes (`leave_types.attributes.configuration` merged with the accrual rule in force). Pure: no I/O.
 */

/** The configuration keys the quote and the submit check apply. Values arrive as stored JSON, so every key is unknown. */
export type QuotePolicyConfiguration = {
  sandwich_rule?: unknown;
  allow_half_day?: unknown;
  advance_notice_days?: unknown;
  backdate_days?: unknown;
  reason_mandatory?: unknown;
  document_after_days?: unknown;
  min_days?: unknown;
  max_days?: unknown;
  allow_negative?: unknown;
  negative_limit?: unknown;
};

export type QuotePolicy = {
  sandwichRule: SandwichRule;
  allowHalfDay: boolean | null;
  advanceNoticeDays: number | null;
  backdateDays: number | null;
  reasonMandatory: boolean;
  documentAfterDays: number | null;
  minDays: number | null;
  maxDays: number | null;
  allowNegative: boolean;
  negativeLimit: number | null;
};

const numberOrNull = (value: unknown): number | null => {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

const TRUE_WORDS = new Set(["true", "yes", "y", "1"]);
const FALSE_WORDS = new Set(["false", "no", "n", "0"]);

const booleanOrNull = (value: unknown): boolean | null => {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (TRUE_WORDS.has(normalized)) return true;
    if (FALSE_WORDS.has(normalized)) return false;
  }
  return null;
};

const sandwichRuleOf = (value: unknown): SandwichRule =>
  typeof value === "string" && (SANDWICH_RULES as readonly string[]).includes(value) ? (value as SandwichRule) : DEFAULT_SANDWICH_RULE;

/** The rules of one leave type, read from its stored configuration; a missing or malformed key means "no rule". */
export function quotePolicy(configuration: QuotePolicyConfiguration): QuotePolicy {
  return {
    sandwichRule: sandwichRuleOf(configuration.sandwich_rule),
    allowHalfDay: booleanOrNull(configuration.allow_half_day),
    advanceNoticeDays: numberOrNull(configuration.advance_notice_days),
    backdateDays: numberOrNull(configuration.backdate_days),
    reasonMandatory: booleanOrNull(configuration.reason_mandatory) ?? false,
    documentAfterDays: numberOrNull(configuration.document_after_days),
    minDays: numberOrNull(configuration.min_days),
    maxDays: numberOrNull(configuration.max_days),
    allowNegative: booleanOrNull(configuration.allow_negative) ?? false,
    negativeLimit: numberOrNull(configuration.negative_limit),
  };
}

export type BalanceVerdict = { after: number; verdict: "ok" | "negative_allowed" | "insufficient" };

/**
 * INV-LEV-01: the balance after a request may not go below zero, unless the leave type's policy allows a negative
 * balance (optionally down to `negativeLimit` days below zero).
 */
export function balanceVerdict(available: number, days: number, policy: Pick<QuotePolicy, "allowNegative" | "negativeLimit">): BalanceVerdict {
  const after = Math.round((available - days) * 100) / 100;
  if (after >= 0) return { after, verdict: "ok" };
  const withinLimit = policy.allowNegative && (policy.negativeLimit === null || -after <= policy.negativeLimit);
  return { after, verdict: withinLimit ? "negative_allowed" : "insufficient" };
}
