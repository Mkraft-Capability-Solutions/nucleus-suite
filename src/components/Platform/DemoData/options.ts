import { COMPANY_DOMAINS, DOCUMENT_KINDS, type CleanupScope, type CompanyDomain, type CurrencyAssignment, type DemoDataOptions, type DemoDataRequest, type DocumentKind, type FxSource, type RunMode } from "./types";

/** Limits mirrored from the server schema; the server stays authoritative. */
export const LIMITS = {
  headcountMin: 1,
  headcountMax: 5000,
  historyMonthsMax: 36,
  logoMaxBytes: 512 * 1024,
  sampleSize: 10,
} as const;

export const LOGO_MIME_TYPES = ["image/png", "image/svg+xml", "image/jpeg"] as const;

/** ISO 3166 country codes offered in the picker (the server's name packs), with the currency each defaults to. Names come from Intl.DisplayNames. */
export const COUNTRY_CURRENCY: Readonly<Record<string, string>> = {
  IN: "INR", US: "USD", GB: "GBP", AE: "AED", SG: "SGD", DE: "EUR",
};

/** Seeder fillers the server accepts; the wizard's module choice enables all of them (they run from the CLI). */
export const MODULE_FILLERS = ["conglomerate", "core", "operational", "gaps"] as const;
export const COUNTRY_CODES = Object.keys(COUNTRY_CURRENCY);

/** One editable department-mix row (share in percent 0-100). */
export type DepartmentRow = { name: string; percent: string };

/** Raw wizard state: strings as typed by the user, converted only when the request is built. */
export type WizardState = {
  tenantSlug: string;
  companyDomain: CompanyDomain;
  countries: string[];
  entityMode: "existing" | "new";
  entityId: string;
  entityName: string;
  emailDomain: string;
  logo: string | null;
  headcount: string;
  femalePercent: string;
  departments: DepartmentRow[];
  joiningFrom: string;
  joiningTo: string;
  historyMonths: string;
  expatPercent: string;
  multiCurrency: boolean;
  currencies: string[];
  assignment: CurrencyAssignment;
  splitPayPercent: string;
  fxSource: FxSource;
  manualRates: Record<string, string>;
  modules: string[];
  documents: DocumentKind[];
};

export function initialWizardState(modules: readonly string[], today: string): WizardState {
  const year = Number(today.slice(0, 4));
  return {
    tenantSlug: "",
    companyDomain: COMPANY_DOMAINS[0],
    countries: [COUNTRY_CODES[0]],
    entityMode: "existing",
    entityId: "",
    entityName: "",
    emailDomain: "",
    logo: null,
    headcount: "100",
    femalePercent: "45",
    departments: [],
    joiningFrom: `${year - 5}${today.slice(4)}`,
    joiningTo: today,
    historyMonths: "12",
    expatPercent: "5",
    multiCurrency: false,
    currencies: [],
    assignment: "entity",
    splitPayPercent: "0",
    fxSource: "stored",
    manualRates: {},
    modules: [...modules],
    documents: [...DOCUMENT_KINDS],
  };
}

/** Field error: locale key under components.Platform.DemoData plus ICU params. */
export type FieldError = { field: string; key: string; params?: Record<string, string | number> };
export type WizardStep = 1 | 2 | 3 | 4 | 5;

const num = (value: string) => (value.trim() === "" ? Number.NaN : Number(value));
const isIsoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

function percentError(field: string, value: string): FieldError | null {
  const n = num(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? null : { field, key: "err_percent" };
}

/** Errors for one step, in field order (the first one receives focus). */
export function validateStep(step: WizardStep, s: WizardState): FieldError[] {
  const errors: FieldError[] = [];
  const push = (error: FieldError | null) => { if (error) errors.push(error); };
  if (step === 1) {
    if (!s.tenantSlug) push({ field: "tenantSlug", key: "err_required" });
    if (s.countries.length === 0) push({ field: "countries", key: "err_countries" });
    if (s.emailDomain.trim() && !EMAIL_DOMAIN.test(s.emailDomain.trim().toLowerCase())) push({ field: "emailDomain", key: "err_email_domain" });
    if (s.entityMode === "new" && s.entityName.trim().length < 2) push({ field: "entityName", key: "err_entity_name" });
  }
  if (step === 2) {
    const headcount = num(s.headcount);
    if (!Number.isInteger(headcount) || headcount < LIMITS.headcountMin || headcount > LIMITS.headcountMax) {
      push({ field: "headcount", key: "err_headcount", params: { min: LIMITS.headcountMin, max: LIMITS.headcountMax } });
    }
    push(percentError("femalePercent", s.femalePercent));
    if (s.departments.length > 0) {
      const bad = s.departments.findIndex((row) => !row.name.trim() || percentError("d", row.percent));
      if (bad >= 0) push({ field: "departments", key: "err_department_row" });
      else if (Math.abs(s.departments.reduce((sum, row) => sum + num(row.percent), 0) - 100) > 0.01) push({ field: "departments", key: "err_department_total" });
    }
    if (!isIsoDate(s.joiningFrom)) push({ field: "joiningFrom", key: "err_date" });
    if (!isIsoDate(s.joiningTo)) push({ field: "joiningTo", key: "err_date" });
    else if (isIsoDate(s.joiningFrom) && s.joiningFrom > s.joiningTo) push({ field: "joiningTo", key: "err_date_order" });
    const history = num(s.historyMonths);
    if (!Number.isInteger(history) || history < 0 || history > LIMITS.historyMonthsMax) push({ field: "historyMonths", key: "err_history", params: { max: LIMITS.historyMonthsMax } });
    push(percentError("expatPercent", s.expatPercent));
  }
  if (step === 3 && s.multiCurrency) {
    if (s.currencies.length < 2) push({ field: "currencies", key: "err_currencies" });
    push(percentError("splitPayPercent", s.splitPayPercent));
    if (s.fxSource === "manual") {
      for (const code of s.currencies) {
        const rate = num(s.manualRates[code] ?? "");
        if (!Number.isFinite(rate) || rate <= 0) { push({ field: `rate_${code}`, key: "err_rate", params: { currency: code } }); break; }
      }
    }
  }
  if (step === 4 && s.modules.length === 0) push({ field: "modules", key: "err_modules" });
  return errors;
}

export function validateAll(s: WizardState): FieldError[] {
  return ([1, 2, 3, 4] as const).flatMap((step) => validateStep(step, s));
}

/** Same hostname rule as the server `demoOptionsSchema`. */
const EMAIL_DOMAIN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Converts the wizard state into the flat wire options (no scope). Call only when validateAll() is empty. */
export function buildOptions(s: WizardState, dryRun: boolean): DemoDataOptions {
  const share = (value: string) => Math.round(num(value) * 100) / 10000;
  const options: DemoDataOptions = {
    companyDomain: s.companyDomain,
    countries: s.countries.map((code) => code.toLowerCase()),
    legalEntity: s.entityMode === "existing" && s.entityId.trim() ? s.entityId.trim() : "auto",
    headcount: num(s.headcount),
    genderRatio: share(s.femalePercent),
    joiningDateRange: { from: s.joiningFrom, to: s.joiningTo },
    historyMonths: num(s.historyMonths),
    expatShare: share(s.expatPercent),
    multiCurrency: s.multiCurrency
      ? {
          enabled: true,
          currencies: [...s.currencies],
          assignment: s.assignment,
          splitPayShare: share(s.splitPayPercent),
          fxSource: s.fxSource,
          ...(s.fxSource === "manual" ? { manualRates: Object.fromEntries(s.currencies.map((code) => [code, num(s.manualRates[code] ?? "")])) } : {}),
        }
      : { enabled: false, currencies: [], assignment: s.assignment, splitPayShare: 0, fxSource: "stored" },
    modules: s.modules.length > 0 ? [...MODULE_FILLERS] : [],
    documents: [...s.documents],
    dryRun,
  };
  if (s.emailDomain.trim()) options.emailDomain = s.emailDomain.trim().toLowerCase();
  if (s.entityMode === "new") options.newLegalEntityName = s.entityName.trim();
  if (s.departments.length > 0) options.departmentMix = Object.fromEntries(s.departments.map((row) => [row.name.trim(), share(row.percent)]));
  if (s.logo) options.logo = s.logo;
  return options;
}

export function buildSeedRequest(s: WizardState, dryRun: boolean): DemoDataRequest {
  return { mode: "seed", scope: { kind: "tenant", tenantSlug: s.tenantSlug }, ...buildOptions(s, dryRun) };
}

/** Tenant slug the cleanup scope belongs to ("" for all companies). */
export function scopeTenantSlug(scope: CleanupScope): string {
  return scope.kind === "all" ? "" : scope.tenantSlug;
}

/** The literal the admin must type to confirm a destructive cleanup for this scope. */
export const ALL_COMPANIES_CONFIRMATION = "ALL";

export function confirmationPhrase(scope: CleanupScope): string {
  return scope.kind === "all" ? ALL_COMPANIES_CONFIRMATION : scope.tenantSlug;
}

export function isScopeComplete(scope: CleanupScope): boolean {
  if (scope.kind === "all") return true;
  if (!scope.tenantSlug) return false;
  return scope.kind === "tenant" || scope.legalEntityId.trim().length > 0;
}

/** Cleanup request: mode, scope and the typed confirmation (real run only); the server defaults the rest. */
export function buildCleanupRequest(mode: Exclude<RunMode, "seed">, scope: CleanupScope, dryRun: boolean, confirm: string): DemoDataRequest {
  const normalised: CleanupScope = scope.kind === "legal_entity" ? { ...scope, legalEntityId: scope.legalEntityId.trim() } : scope;
  return { mode, scope: normalised, dryRun, ...(dryRun ? {} : { confirm }) };
}

/** Where a server validation path lands in the wizard: step, field and locale key. Longest matching prefix wins. */
const SERVER_FIELD_MAP: ReadonlyArray<{ prefix: string; step: WizardStep; field: string; key: string }> = [
  { prefix: "scope", step: 1, field: "tenantSlug", key: "err_required" },
  { prefix: "countries", step: 1, field: "countries", key: "err_countries" },
  { prefix: "newLegalEntityName", step: 1, field: "entityName", key: "err_entity_name" },
  { prefix: "legalEntity", step: 1, field: "entityId", key: "err_entity_invalid" },
  { prefix: "logo", step: 1, field: "logo", key: "err_logo_size" },
  { prefix: "headcount", step: 2, field: "headcount", key: "err_headcount" },
  { prefix: "genderRatio", step: 2, field: "femalePercent", key: "err_percent" },
  { prefix: "departmentMix", step: 2, field: "departments", key: "err_department_row" },
  { prefix: "joiningDateRange.to", step: 2, field: "joiningTo", key: "err_date_order" },
  { prefix: "joiningDateRange", step: 2, field: "joiningFrom", key: "err_date" },
  { prefix: "historyMonths", step: 2, field: "historyMonths", key: "err_history" },
  { prefix: "expatShare", step: 2, field: "expatPercent", key: "err_percent" },
  { prefix: "multiCurrency.currencies", step: 3, field: "currencies", key: "err_currencies" },
  { prefix: "multiCurrency.splitPayShare", step: 3, field: "splitPayPercent", key: "err_percent" },
  { prefix: "multiCurrency", step: 3, field: "currencies", key: "err_currencies" },
  { prefix: "modules", step: 4, field: "modules", key: "err_modules" },
  { prefix: "documents", step: 4, field: "modules", key: "err_documents" },
];

export type ServerFieldError = FieldError & { step: WizardStep };

/** Maps server `details[]` (dotted field paths) to localized wizard field errors; unknown paths are dropped. */
export function mapServerErrors(details: ReadonlyArray<{ field?: string; issue?: string }>): ServerFieldError[] {
  const out: ServerFieldError[] = [];
  for (const detail of details) {
    const path = detail.field ?? "";
    const rate = /^multiCurrency\.manualRates\.([A-Z]{3})$/.exec(path);
    let entry: ServerFieldError | null = null;
    if (rate) entry = { step: 3, field: `rate_${rate[1]}`, key: "err_rate", params: { currency: rate[1]! } };
    else if (path === "headcount" && detail.issue === "too_large") entry = { step: 2, field: "headcount", key: "err_headcount_too_large" };
    else {
      const hit = SERVER_FIELD_MAP.filter((m) => path === m.prefix || path.startsWith(`${m.prefix}.`)).sort((x, y) => y.prefix.length - x.prefix.length)[0];
      if (hit) {
        const params = hit.key === "err_headcount" ? { min: LIMITS.headcountMin, max: LIMITS.headcountMax } : hit.key === "err_history" ? { max: LIMITS.historyMonthsMax } : undefined;
        entry = { step: hit.step, field: hit.field, key: hit.key, ...(params ? { params } : {}) };
      }
    }
    if (entry && !out.some((e) => e.field === entry.field)) out.push(entry);
  }
  return out.sort((a, b) => a.step - b.step);
}

export function toggle<T>(list: readonly T[], value: T, on: boolean): T[] {
  return on ? (list.includes(value) ? [...list] : [...list, value]) : list.filter((item) => item !== value);
}

/** Validates a logo file before it is read; returns a locale key or null. */
export function logoError(file: { type: string; size: number }): string | null {
  if (!(LOGO_MIME_TYPES as readonly string[]).includes(file.type)) return "err_logo_type";
  if (file.size > LIMITS.logoMaxBytes) return "err_logo_size";
  return null;
}
