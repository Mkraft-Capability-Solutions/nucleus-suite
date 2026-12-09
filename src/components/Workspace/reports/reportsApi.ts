import { userErrorMessage } from "@/lib/errors/user-message";
import type { ReportCatalogEntry, ReportFilters, ReportRunHistoryEntry, ReportRunResult, ReportSavedView } from "@/lib/reports/types";

/**
 * Client access to /api/v1/reports. Reads and writes return the envelope's `data`; a failure throws a ReportsApiError
 * carrying the HTTP status so the screen can show its own localised message (403 / 401 use the shared user-safe text).
 */

export type ReportLookups = { legalEntities: Array<{ id: string; name: string }>; departments: string[]; locations: string[] };
export type LibraryState = { recentRuns: ReportRunHistoryEntry[]; savedViews: ReportSavedView[]; lookups: ReportLookups };
export type CatalogItem = ReportCatalogEntry & { type: "report"; version: number };

export class ReportsApiError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message);
  }
}

type Envelope<T> = { data?: T; error?: { message?: string } };

async function request<T>(method: "POST" | "PUT" | "DELETE", path: string, body: unknown, fallbackMessage: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method, cache: "no-store",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ReportsApiError(userErrorMessage(new TypeError(fallbackMessage)), null);
  }
  if (response.status === 204) return undefined as T;
  const payload = (await response.json().catch(() => null)) as Envelope<T> | null;
  if (!response.ok || payload === null || payload.data === undefined) {
    // Sign-in, permission and missing-record failures have shared wording; every other failure uses this screen's own.
    const shared = [401, 403, 404, 429].includes(response.status);
    throw new ReportsApiError(shared ? userErrorMessage({ status: response.status }) : fallbackMessage, response.status);
  }
  return payload.data;
}

export const CATALOG_PATH = "/api/v1/reports/catalog";
export const LIBRARY_STATE_PATH = "/api/v1/reports/workspace";
export const runReportRequest = (reportId: string, filters: ReportFilters, page: number, pageSize: number, fallback: string) =>
  request<ReportRunResult>("POST", `/api/v1/reports/${encodeURIComponent(reportId)}/run`, { filters, page, pageSize }, fallback);
export const saveViewRequest = (reportId: string, name: string, filters: ReportFilters, fallback: string) =>
  request<ReportSavedView>("POST", "/api/v1/reports/views", { reportId, name, filters }, fallback);
export const deleteViewRequest = (id: string, fallback: string) => request<void>("DELETE", `/api/v1/reports/views/${encodeURIComponent(id)}`, undefined, fallback);
export const setFavouriteRequest = (reportId: string, favourite: boolean, fallback: string) =>
  request<{ favourite: boolean }>("PUT", "/api/v1/reports/favourites", { reportId, favourite }, fallback);

/** Same-origin download URL for an export (the browser sends the session cookie). */
export function exportUrl(reportId: string, format: string, filters: ReportFilters, locale: string): string {
  const query = new URLSearchParams({ format, filters: JSON.stringify(filters), locale });
  return `/api/v1/reports/${encodeURIComponent(reportId)}/export?${query.toString()}`;
}
