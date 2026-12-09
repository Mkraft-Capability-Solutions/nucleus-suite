import { z } from "zod";
import { SUPPORTED_COUNTRIES } from "./names";

export const COMPANY_DOMAINS = ["it", "manufacturing", "hospitality", "services", "retail", "healthcare", "finance"] as const;
export const DOCUMENT_KINDS = ["offer", "appointment", "payslips", "form16", "experience_relieving", "transfer", "confirmation", "policy_ack", "expat_records"] as const;
/** Module fillers the CLI can run after the employees exist (they map to the demo seeders, see engine.ts). */
export const MODULE_KEYS = ["conglomerate", "core", "operational", "gaps"] as const;
export const MODES = ["seed", "clean-demo", "clean-transactional"] as const;

const slug = z.string().trim().min(1).max(80).regex(/^[a-z0-9-]+$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** A DNS hostname (at least two labels), lower-cased: the mailbox domain of generated employees. */
const HOSTNAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const emailDomain = z.string().trim().toLowerCase().regex(HOSTNAME, "Enter a domain such as company.com.");
const currency = z.string().regex(/^[A-Z]{3}$/);

export const scopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tenant"), tenantSlug: slug }),
  z.object({ kind: z.literal("legal_entity"), tenantSlug: slug, legalEntityId: z.guid() }),
  z.object({ kind: z.literal("all") }),
]);
export type DemoScope = z.infer<typeof scopeSchema>;

export const demoOptionsSchema = z.object({
  mode: z.enum(MODES),
  scope: scopeSchema,
  companyDomain: z.enum(COMPANY_DOMAINS).default("it"),
  countries: z.array(z.enum(SUPPORTED_COUNTRIES)).min(1).default(["in"]),
  legalEntity: z.union([z.literal("auto"), z.guid()]).default("auto"),
  /** Name of a new legal entity to create (in the batch transaction) and seed into; overrides `legalEntity`. */
  newLegalEntityName: z.string().trim().min(2).max(220).optional(),
  headcount: z.number().int().min(0).max(5000).default(150),
  genderRatio: z.number().min(0).max(1).default(0.45),
  departmentMix: z.record(z.string(), z.number().min(0)).optional(),
  joiningDateRange: z.object({ from: isoDate, to: isoDate }).refine((r) => r.from <= r.to, "from must not be after to").optional(),
  historyMonths: z.number().int().min(1).max(36).default(6),
  expatShare: z.number().min(0).max(1).default(0),
  multiCurrency: z.object({
    enabled: z.boolean().default(false),
    currencies: z.array(currency).default([]),
    assignment: z.enum(["entity", "employee"]).default("entity"),
    splitPayShare: z.number().min(0).max(1).default(0),
    fxSource: z.enum(["stored", "manual"]).default("stored"),
    manualRates: z.record(currency, z.number().positive()).default({}),
  }).default({ enabled: false, currencies: [], assignment: "entity", splitPayShare: 0, fxSource: "stored", manualRates: {} }),
  modules: z.array(z.enum(MODULE_KEYS)).default([]),
  documents: z.array(z.enum(DOCUMENT_KINDS)).default([]),
  logo: z.string().max(500).optional(),
  /** Mailbox domain for generated employee e-mails and for finding existing users to give an employee record. Default: demo.invalid. */
  emailDomain: emailDomain.optional(),
  /** Opt-in: create a least-privilege membership for existing users on the e-mail domain that have none in this company. */
  /** E-mail of the existing user who receives the owner role when a membership is created (the company creator). */
  ownerEmail: z.string().trim().toLowerCase().email().optional(),
  linkExistingUsers: z.boolean().default(false),
  dryRun: z.boolean().default(true),
  /** Required for destructive clean-up: the tenant slug, or the literal "ALL" for scope all. */
  confirm: z.string().optional(),
}).superRefine((value, ctx) => {
  if (value.mode === "seed" && value.scope.kind === "all") ctx.addIssue({ code: "custom", path: ["scope"], message: "Seeding needs one tenant." });
  if (value.multiCurrency.fxSource === "manual" && value.multiCurrency.enabled) {
    for (const code of value.multiCurrency.currencies) {
      if (!(code in value.multiCurrency.manualRates)) ctx.addIssue({ code: "custom", path: ["multiCurrency", "manualRates", code], message: "Manual rate missing." });
    }
  }
  if (!value.dryRun && (value.mode === "clean-transactional" || (value.mode === "clean-demo" && value.scope.kind === "all"))) {
    const expected = value.scope.kind === "all" ? "ALL" : value.scope.tenantSlug;
    if (value.confirm !== expected) ctx.addIssue({ code: "custom", path: ["confirm"], message: `Must equal ${expected}.` });
  }
});
export type DemoOptions = z.infer<typeof demoOptionsSchema>;
export type DemoOptionsInput = z.input<typeof demoOptionsSchema>;

export function parseDemoOptions(input: unknown): DemoOptions {
  return demoOptionsSchema.parse(input);
}
