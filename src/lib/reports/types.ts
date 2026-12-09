import { z } from "zod";

/**
 * Report library contract shared by the API (src/server/modules/reports) and the Reports hub UI
 * (src/components/Workspace/reports). The catalogue is code: one registry serves the hub and every module's Reports
 * entry. Labels are locale keys under the `reports` namespace, never literal text.
 */

export const REPORT_DOMAINS = ["people", "attendance_time", "leave", "payroll", "statutory", "talent", "recruitment", "assets", "audit"] as const;
export type ReportDomain = (typeof REPORT_DOMAINS)[number];

export const REPORT_FILTER_KEYS = ["period", "from", "to", "legalEntityId", "location", "department", "costCentre", "status", "search"] as const;
export type ReportFilterKey = (typeof REPORT_FILTER_KEYS)[number];

export const REPORT_EXPORT_FORMATS = ["csv", "xlsx", "pdf"] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];

export const REPORT_COLUMN_TYPES = ["text", "number", "date", "datetime", "minutes", "money", "status", "period", "label"] as const;
export type ReportColumnType = (typeof REPORT_COLUMN_TYPES)[number];

/**
 * Value vocabularies a `label` column resolves through locale keys (`reports.values.<set>.<value>`); a value the
 * locale files do not name is shown in readable form, never as the raw key.
 */
export const REPORT_LABEL_SETS = ["category", "statutory_head", "state", "day_status", "audit_action", "record_type"] as const;
export type ReportLabelSet = (typeof REPORT_LABEL_SETS)[number];

/** Whose rows a report returns for the caller: their own, their team (reporting line / ladder), or the organisation. */
export type ReportScope = "self" | "team" | "tenant";

export type ReportColumn = { key: string; labelKey: string; type: ReportColumnType; labelSet?: ReportLabelSet };

/** Where the matching Insights dashboard lives (workspace tab + sub-feature), when one exists. */
export type InsightsLink = { tab: string; sub: string };

export type ReportCatalogEntry = {
  id: string;
  domain: ReportDomain;
  titleKey: string;
  descriptionKey: string;
  /** Why a run can come back empty for this report (shown with the empty result). */
  emptyKey: string;
  filters: readonly ReportFilterKey[];
  /** Filters the run refuses without (e.g. a payroll period). */
  required: readonly ReportFilterKey[];
  columns: readonly ReportColumn[];
  /** `ready`: runs and exports; `pending`: listed in the catalogue, data source not built yet (no fake rows). */
  status: "ready" | "pending";
  insights: InsightsLink | null;
  favourite: boolean;
};

export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
export const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const REPORT_LIMITS = { pageSizeDefault: 25, pageSizeMax: 100, exportRowMax: 5000, searchMax: 80, viewNameMax: 80, historyMax: 25 } as const;

export const reportFiltersSchema = z
  .object({
    period: z.string().regex(PERIOD_PATTERN).optional(),
    from: z.string().regex(ISO_DATE_PATTERN).optional(),
    to: z.string().regex(ISO_DATE_PATTERN).optional(),
    legalEntityId: z.guid().optional(),
    location: z.string().trim().min(1).max(120).optional(),
    department: z.string().trim().min(1).max(120).optional(),
    costCentre: z.string().trim().min(1).max(120).optional(),
    status: z.string().trim().min(1).max(40).optional(),
    search: z.string().trim().max(REPORT_LIMITS.searchMax).optional(),
  })
  .strict()
  .refine((value) => !value.from || !value.to || value.from <= value.to, { path: ["to"], message: "report_range_order" });
export type ReportFilters = z.infer<typeof reportFiltersSchema>;

export const runReportSchema = z.object({
  filters: reportFiltersSchema.default({}),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(REPORT_LIMITS.pageSizeMax).default(REPORT_LIMITS.pageSizeDefault),
});
export type RunReportInput = z.infer<typeof runReportSchema>;

export const saveViewSchema = z.object({
  reportId: z.string().min(1).max(120),
  name: z.string().trim().min(1).max(REPORT_LIMITS.viewNameMax),
  filters: reportFiltersSchema,
});
export type SaveViewInput = z.infer<typeof saveViewSchema>;

export const favouriteSchema = z.object({ reportId: z.string().min(1).max(120), favourite: z.boolean() });

export type ReportCell = string | number | boolean | null;
export type ReportRow = Record<string, ReportCell>;

export type ReportRunResult = {
  reportId: string;
  scope: ReportScope;
  columns: readonly ReportColumn[];
  rows: ReportRow[];
  page: number;
  pageSize: number;
  total: number;
  generatedAt: string;
};

export type ReportRunHistoryEntry = { id: string; reportId: string; kind: "run" | "export"; format: ReportExportFormat | null; filters: ReportFilters; rowCount: number; createdAt: string };
export type ReportSavedView = { id: string; reportId: string; name: string; filters: ReportFilters; updatedAt: string };
