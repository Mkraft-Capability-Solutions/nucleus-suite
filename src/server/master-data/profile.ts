import { z } from "zod";
import { COUNTRY_PACKS, defaultDepartments, defaultGrades, SUPPORTED_MASTER_COUNTRIES } from "./packs";

/** The 11 UI locales a tenant may enable. */
export const MASTER_LOCALES = ["en", "hi", "mr", "ta", "te", "bn", "es", "fr", "de", "ja", "ar"] as const;
export const ENTITY_KINDS = ["holding", "company", "subsidiary", "division", "branch"] as const;
export const PAY_KINDS = ["earning", "deduction", "employer_contribution"] as const;

const code = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const name = z.string().trim().min(1).max(160);
const codeName = z.object({ code, name });

/** Company profile collected by the CLI prompts or the platform console; everything master data is generated from. */
export const masterProfileSchema = z.object({
  tenantSlug: z.string().trim().min(1).max(80),
  legalName: name,
  country: z.enum(SUPPORTED_MASTER_COUNTRIES as [string, ...string[]]),
  currency: z.string().trim().regex(/^[A-Z]{3}$/),
  timezone: z.string().trim().min(1).max(64).refine((tz) => { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }, "invalid_timezone"),
  fiscalYearStartMonth: z.number().int().min(1).max(12),
  locales: z.array(z.enum(MASTER_LOCALES)).min(1),
  defaultLocale: z.enum(MASTER_LOCALES),
  entities: z.array(codeName.extend({ kind: z.enum(ENTITY_KINDS) })).min(1).max(50),
  locations: z.array(codeName.extend({ city: name, state: name })).min(1).max(200),
  departments: z.array(codeName).min(1).max(200),
  grades: z.array(codeName.extend({ level: z.number().int().min(1).max(50) })).min(1).max(50),
  leaveTypes: z.array(codeName.extend({ annualDays: z.number().min(0).max(400), carryForward: z.number().min(0).max(400), paid: z.boolean() })).min(1).max(50),
  holidayRegion: z.enum(SUPPORTED_MASTER_COUNTRIES as [string, ...string[]]),
  holidayYears: z.array(z.number().int().min(2000).max(2100)).min(1).max(3),
  statutoryRegime: z.string().trim().regex(/^[A-Z]{2}-[A-Z0-9-]+$/),
  payComponents: z.array(codeName.extend({ kind: z.enum(PAY_KINDS) })).min(1).max(100),
}).superRefine((profile, ctx) => {
  if (!profile.locales.includes(profile.defaultLocale)) ctx.addIssue({ code: "custom", path: ["defaultLocale"], message: "not_in_locales" });
  for (const key of ["entities", "locations", "departments", "grades", "leaveTypes", "payComponents"] as const) {
    const codes = profile[key].map((row) => row.code.toUpperCase());
    if (new Set(codes).size !== codes.length) ctx.addIssue({ code: "custom", path: [key], message: "duplicate_code" });
  }
});
export type MasterProfile = z.infer<typeof masterProfileSchema>;

/** Short uppercase code from a name: "Atlas Components Pvt Ltd" -> "ATLAS". */
export function entityCode(legalName: string): string {
  const word = legalName.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).find((w) => w.length >= 2) ?? "ENT";
  return `LE-${word.slice(0, 12)}`;
}

/** Default profile from the country pack and the tenant row; the CLI and the console start from this. */
export function defaultProfile(input: { tenantSlug: string; legalName: string; country?: string | null; currency?: string | null; timezone?: string | null }, year: number): MasterProfile {
  const country = input.country && COUNTRY_PACKS[input.country] ? input.country : "IN";
  // Safe: `country` is a key of COUNTRY_PACKS by the check above.
  const pack = COUNTRY_PACKS[country]!;
  return {
    tenantSlug: input.tenantSlug,
    legalName: input.legalName,
    country,
    currency: input.currency && /^[A-Z]{3}$/.test(input.currency) ? input.currency : pack.currency,
    timezone: input.timezone || pack.timezone,
    fiscalYearStartMonth: pack.fiscalYearStartMonth,
    locales: ["en"],
    defaultLocale: "en",
    entities: [{ code: entityCode(input.legalName), name: input.legalName, kind: "company" }],
    locations: pack.locations.map((l) => ({ ...l })),
    departments: defaultDepartments(),
    grades: defaultGrades(),
    leaveTypes: pack.leaveTypes.map((l) => ({ ...l })),
    holidayRegion: country,
    holidayYears: [year, year + 1],
    statutoryRegime: pack.statutoryRegime,
    payComponents: pack.payComponents.map((p) => ({ ...p })),
  };
}
