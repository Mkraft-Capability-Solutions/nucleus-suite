import "server-only";

import { getMessagesForLocale, translate } from "@/lib/i18n";
import { missingLabel } from "@/lib/display/missing";
import { cellDisplay } from "@/lib/reports/format";
import { defaultLocale, supportedLanguages } from "@/locales";
import { REPORT_LIMITS, type ReportCatalogEntry, type ReportDomain, type ReportExportFormat, type ReportFilters, type ReportRunHistoryEntry, type ReportRunResult, type ReportSavedView, type SaveViewInput } from "@/lib/reports/types";
import type { Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { renderExport, type ExportFile } from "./export";
import { canSeeReport, REPORT_REGISTRY, reportFor, type ReportDefinition, type SourceResult } from "./registry";
import { deleteView, type ReportLookups, insertRun, selectFavourites, selectLookups, selectRecentRuns, selectViews, setFavourite, upsertView } from "./repository";

/**
 * Report library service: RBAC-filtered catalogue, paginated runs, exports (CSV / XLSX / PDF) and the member's
 * favourites, saved views and run history. Every run and export writes a report_runs row and an audit event.
 * Access to the rows themselves is decided by each report's source (the owning module's scope and masking rules);
 * this layer only decides which reports exist for the caller.
 */

const FILTER_PRESENCE_ISSUE = "required";

export async function listCatalog(access: Access, domain: ReportDomain | null): Promise<ReportCatalogEntry[]> {
  const favourites = await selectFavourites(access);
  return REPORT_REGISTRY
    .filter((definition) => (domain === null || definition.domain === domain) && canSeeReport(definition, access.context))
    .map((definition) => toEntry(definition, favourites.has(definition.id)));
}

function toEntry(definition: ReportDefinition, favourite: boolean): ReportCatalogEntry {
  return {
    id: definition.id,
    domain: definition.domain,
    titleKey: `reports.catalog.${definition.id}.title`,
    descriptionKey: `reports.catalog.${definition.id}.description`,
    emptyKey: `reports.empty.${definition.id}`,
    filters: definition.filters,
    required: definition.required ?? [],
    columns: definition.columns,
    status: definition.source ? "ready" : "pending",
    insights: definition.insights,
    favourite,
  };
}

/** Keep only the filters the report declares; reject a run that lacks a required one. */
export function normalizeFilters(definition: Pick<ReportDefinition, "filters" | "required">, filters: ReportFilters): ReportFilters {
  const allowed = new Set<string>(definition.filters);
  const kept = Object.fromEntries(Object.entries(filters).filter(([key, value]) => allowed.has(key) && value !== undefined && value !== "")) as ReportFilters;
  const missing = (definition.required ?? []).filter((key) => kept[key] === undefined);
  if (missing.length > 0) {
    throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "A required filter is missing.", details: missing.map((field) => ({ field: `filters.${field}`, issue: FILTER_PRESENCE_ISSUE })) });
  }
  return kept;
}

function runnable(definition: ReportDefinition): NonNullable<ReportDefinition["source"]> {
  if (!definition.source) {
    throw new HttpError({ status: 409, code: "REPORT_NOT_AVAILABLE", message: "This report is listed in the catalogue but its data source is not available yet." });
  }
  return definition.source;
}

export async function runReport(access: Access, reportId: string, input: { filters: ReportFilters; page: number; pageSize: number }, requestId: string, now: Date = new Date()): Promise<ReportRunResult> {
  const definition = reportFor(access, reportId);
  const source = runnable(definition);
  const filters = normalizeFilters(definition, input.filters);
  const started = Date.now();
  const result = await source(access, filters, { limit: input.pageSize, offset: (input.page - 1) * input.pageSize });
  // Only the first page is logged, so paging through one result does not flood the history.
  if (input.page === 1) await insertRun(access, { reportId, kind: "run", format: null, filters, rowCount: result.total, durationMs: Date.now() - started, requestId });
  return { reportId, scope: result.scope, columns: definition.columns, rows: result.rows, page: input.page, pageSize: input.pageSize, total: result.total, generatedAt: now.toISOString() };
}

export function localeOrDefault(candidate: string | null): string {
  return candidate && supportedLanguages.some((language) => language.code === candidate) ? candidate : defaultLocale;
}

export async function exportReport(access: Access, reportId: string, format: ReportExportFormat, filtersInput: ReportFilters, locale: string, requestId: string, now: Date = new Date()): Promise<ExportFile & { fileName: string }> {
  const definition = reportFor(access, reportId);
  const source = runnable(definition);
  const filters = normalizeFilters(definition, filtersInput);
  const started = Date.now();
  const result: SourceResult = await source(access, filters, { limit: REPORT_LIMITS.exportRowMax + 1, offset: 0 });
  if (result.rows.length > REPORT_LIMITS.exportRowMax) {
    throw new HttpError({ status: 422, code: "EXPORT_TOO_LARGE", message: `This export exceeds ${REPORT_LIMITS.exportRowMax} rows. Narrow the filters and try again.` });
  }
  const messages = getMessagesForLocale(locale);
  const labels = Object.fromEntries(definition.columns.map((column) => [column.key, translate(messages, column.labelKey)]));
  const title = translate(messages, `reports.catalog.${definition.id}.title`);
  const t = (key: string, fallback?: string) => translate(messages, key, fallback);
  const missing = missingLabel((key, fallback) => translate(messages, key, fallback));
  const file = renderExport(format, {
    columns: definition.columns, labels, rows: result.rows, title,
    display: (column, row) => cellDisplay(column, row, locale, t, missing),
    subtitle: translate(messages, "reports.export.generated", { date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(now), rows: result.rows.length }),
    footer: translate(messages, "reports.export.confidential"),
  });
  await insertRun(access, { reportId, kind: "export", format, filters, rowCount: result.rows.length, durationMs: Date.now() - started, requestId });
  return { ...file, fileName: `${definition.id}-${now.toISOString().slice(0, 10)}.${file.extension}` };
}

export async function toggleFavourite(access: Access, reportId: string, favourite: boolean): Promise<void> {
  reportFor(access, reportId);
  await setFavourite(access, reportId, favourite);
}

export async function libraryState(access: Access): Promise<{ recentRuns: ReportRunHistoryEntry[]; savedViews: ReportSavedView[]; lookups: ReportLookups }> {
  const [recentRuns, savedViews, lookups] = await Promise.all([selectRecentRuns(access), selectViews(access), selectLookups(access)]);
  const visible = new Set(REPORT_REGISTRY.filter((definition) => canSeeReport(definition, access.context)).map((definition) => definition.id));
  return { recentRuns: recentRuns.filter((run) => visible.has(run.reportId)), savedViews: savedViews.filter((view) => visible.has(view.reportId)), lookups };
}

export async function saveView(access: Access, input: SaveViewInput): Promise<ReportSavedView> {
  const definition = reportFor(access, input.reportId);
  return upsertView(access, { reportId: input.reportId, name: input.name, filters: normalizeFilters({ filters: definition.filters }, input.filters) });
}

export async function removeView(access: Access, id: string): Promise<void> {
  if (!(await deleteView(access, id))) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The saved view was not found." });
}
