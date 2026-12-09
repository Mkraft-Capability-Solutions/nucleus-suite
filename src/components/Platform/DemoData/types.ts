/** Wire contract for /api/v1/platform/demo-data/* (server engine owns the implementation). */

export const COMPANY_DOMAINS = ["it", "manufacturing", "hospitality", "services", "retail", "healthcare", "finance"] as const;
export type CompanyDomain = (typeof COMPANY_DOMAINS)[number];

export const DOCUMENT_KINDS = [
  "offer",
  "appointment",
  "payslips",
  "form16",
  "experience_relieving",
  "transfer",
  "confirmation",
  "policy_ack",
  "expat_records",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const RUN_MODES = ["seed", "clean-demo", "clean-transactional"] as const;
export type RunMode = (typeof RUN_MODES)[number];

export type CurrencyAssignment = "entity" | "employee";
export type FxSource = "stored" | "manual";

export type CleanupScope =
  | { kind: "tenant"; tenantSlug: string }
  | { kind: "legal_entity"; tenantSlug: string; legalEntityId: string }
  | { kind: "all" };

/** Flat wire body shared with the server `demoOptionsSchema` and the CLI. */
export type DemoDataOptions = {
  companyDomain: CompanyDomain;
  /** Mailbox domain for generated employee e-mails; omitted when blank. */
  emailDomain?: string;
  /** Lowercase ISO 3166 codes supported by the server name packs. */
  countries: string[];
  /** "auto" or the id of an existing legal entity. */
  legalEntity: string;
  /** Name of a legal entity to create inside the same transaction (overrides `legalEntity`). */
  newLegalEntityName?: string;
  headcount: number;
  genderRatio: number;
  departmentMix?: Record<string, number>;
  joiningDateRange: { from: string; to: string };
  historyMonths: number;
  expatShare: number;
  multiCurrency: {
    enabled: boolean;
    currencies: string[];
    assignment: CurrencyAssignment;
    splitPayShare: number;
    fxSource: FxSource;
    manualRates?: Record<string, number>;
  };
  modules: string[];
  documents: DocumentKind[];
  logo?: string;
  dryRun: boolean;
};

/** Seed sends every option; clean-up sends only mode, scope, dryRun and the typed confirmation. */
export type DemoDataRequest = { mode: RunMode; scope: CleanupScope; confirm?: string; dryRun: boolean } & Partial<DemoDataOptions>;

export type PerTableRow = { table: string; created: number; deleted: number; skipped: number; reason?: string };
export type SamplePerson = { name: string; department: string; entity: string; currency: string; expat: boolean };
export type CurrencyTotal = { currency: string; headcount: number; monthlyPayrollMinor: number; groupCurrencyMinor: number };

export type DemoDataReport = {
  batchId: string;
  mode: RunMode;
  dryRun: boolean;
  startedAt: string;
  finishedAt: string;
  actor: string;
  tenant: string;
  scope?: CleanupScope;
  groupCurrency?: string;
  perTable: PerTableRow[];
  sample: SamplePerson[];
  byCurrency: CurrencyTotal[];
  warnings: string[];
  errors: string[];
};

export type ProblemDetails = {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  errors?: Array<{ field?: string; message?: string; issue?: string }>;
  /** Server field-level details (`error.details[]`), as `{ field: dotted path, issue }`. */
  details?: Array<{ field?: string; issue?: string }>;
};

export type PlatformTenant = { id: string; name: string; slug: string; status: string };
