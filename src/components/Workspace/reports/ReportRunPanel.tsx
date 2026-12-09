"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Download, ExternalLink, Play, RefreshCw, Save, Star, Trash2 } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import OverflowTabs, { overflowTabLabelClass } from "@/components/Common/OverflowTabs";
import { useHRMS } from "@/context/HRMSContext";
import { useTranslation } from "@/context/I18nContext";
import { cleanFilters, pageCount } from "@/lib/reports/format";
import { REPORT_EXPORT_FORMATS, REPORT_LIMITS, type ReportExportFormat, type ReportFilterKey, type ReportFilters, type ReportRunHistoryEntry, type ReportRunResult, type ReportSavedView } from "@/lib/reports/types";
import { DomainChip } from "./ReportCard";
import ReportFilterBar, { type FilterValues } from "./ReportFilterBar";
import ReportResultTable from "./ReportResultTable";
import { defaultPeriod, PAGE_SIZES } from "./model";
import { deleteViewRequest, exportUrl, runReportRequest, saveViewRequest, setFavouriteRequest, type CatalogItem, type ReportLookups } from "./reportsApi";
import styles from "./ReportsView.module.css";

type Toast = (title: string, message: string, type?: "success" | "error" | "info" | "warning") => void;
type Tab = "results" | "history";
type RunState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; result: ReportRunResult; applied: ReportFilters }
  | { status: "error"; message: string };

type Props = {
  entry: CatalogItem;
  favourite: boolean;
  /** Filters to start from (a saved view or an earlier run); the report's own defaults otherwise. */
  initialFilters: ReportFilters;
  lookups: ReportLookups | null;
  views: readonly ReportSavedView[];
  history: readonly ReportRunHistoryEntry[];
  onBack: () => void;
  onToggleFavourite: (entry: CatalogItem) => void;
  onLibraryChanged: () => void;
  onOpenInsights?: (navId: string) => void;
};

const REQUIRED_DEFAULT: Partial<Record<ReportFilterKey, (entry: CatalogItem) => string>> = { period: (entry) => defaultPeriod(entry.domain) };

function startValues(entry: CatalogItem, initial: ReportFilters, required: readonly ReportFilterKey[]): FilterValues {
  const values: FilterValues = {};
  for (const key of entry.filters) {
    const given = initial[key];
    const fallback = required.includes(key) ? REQUIRED_DEFAULT[key]?.(entry) : undefined;
    if (given !== undefined) values[key] = given;
    else if (fallback !== undefined) values[key] = fallback;
  }
  return values;
}

/**
 * One report: filters, saved views, Run, the paginated result and CSV / Excel / PDF export, plus this report's run
 * history. Every figure comes from POST /api/v1/reports/{id}/run (tenant scoped, RBAC checked on the server); a
 * pending report explains why it cannot run and links to its Insights dashboard when there is one.
 */
export default function ReportRunPanel({ entry, favourite, initialFilters, lookups, views, history, onBack, onToggleFavourite, onLibraryChanged, onOpenInsights }: Props) {
  const { t, locale } = useTranslation();
  const { showToast } = (useHRMS() ?? {}) as { showToast?: Toast };
  const required = entry.required ?? [];
  const [values, setValues] = useState<FilterValues>(() => startValues(entry, initialFilters, required));
  const [run, setRun] = useState<RunState>({ status: "idle" });
  const [pageSize, setPageSize] = useState<number>(REPORT_LIMITS.pageSizeDefault);
  const [tab, setTab] = useState<Tab>("results");
  const [viewName, setViewName] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [selectedView, setSelectedView] = useState("");
  const [busy, setBusy] = useState<ReportExportFormat | "view" | null>(null);
  const requestSeq = useRef(0);

  const pending = entry.status === "pending";
  const filters = cleanFilters(values);
  const rangeInvalid = Boolean(values.from && values.to && values.from > values.to);
  const missingRequired = required.some((key) => !values[key]);
  const canRun = !pending && !missingRequired && !rangeInvalid && run.status !== "loading";
  const title = t(entry.titleKey);
  const viewsForReport = views.filter((view) => view.reportId === entry.id);
  const historyForReport = history.filter((item) => item.reportId === entry.id);

  const setValue = (key: ReportFilterKey, value: string) => setValues((current) => ({ ...current, [key]: value }));

  const execute = async (page: number, size: number, applied: ReportFilters) => {
    const seq = ++requestSeq.current;
    setRun({ status: "loading" });
    try {
      const result = await runReportRequest(entry.id, applied, page, size, t("reports.run.run_failed"));
      if (seq !== requestSeq.current) return;
      setRun({ status: "ready", result, applied });
      setTab("results");
      if (page === 1) onLibraryChanged();
    } catch (error) {
      if (seq !== requestSeq.current) return;
      setRun({ status: "error", message: error instanceof Error ? error.message : t("reports.run.run_failed") });
    }
  };

  const applyView = (id: string) => {
    setSelectedView(id);
    const view = viewsForReport.find((item) => item.id === id);
    if (view) setValues(startValues(entry, view.filters, required));
  };

  const saveView = async () => {
    const name = (viewName ?? "").trim();
    if (!name) return;
    setBusy("view");
    try {
      const saved = await saveViewRequest(entry.id, name, filters, t("reports.run.view_save_failed"));
      setViewName(null);
      setSelectedView(saved.id);
      onLibraryChanged();
      showToast?.(title, t("reports.run.view_saved", { name: saved.name }), "success");
    } catch (error) {
      showToast?.(title, error instanceof Error ? error.message : t("reports.run.view_save_failed"), "error");
    } finally {
      setBusy(null);
    }
  };

  const removeView = async () => {
    if (!selectedView) return;
    setBusy("view");
    try {
      await deleteViewRequest(selectedView, t("reports.run.view_delete_failed"));
      setSelectedView("");
      setConfirmDelete(false);
      onLibraryChanged();
      showToast?.(title, t("reports.run.view_deleted"), "success");
    } catch (error) {
      showToast?.(title, error instanceof Error ? error.message : t("reports.run.view_delete_failed"), "error");
    } finally {
      setBusy(null);
    }
  };

  const download = async (format: ReportExportFormat) => {
    setBusy(format);
    try {
      const applied = run.status === "ready" ? run.applied : filters;
      const response = await fetch(exportUrl(entry.id, format, applied, locale), { cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 422 ? t("reports.run.export_too_large") : t("reports.run.export_failed"));
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? `${entry.id}.${format}`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      onLibraryChanged();
      showToast?.(title, t("reports.run.export_started", { format: t(`reports.run.export_${format}`) }), "success");
    } catch (error) {
      showToast?.(title, error instanceof Error ? error.message : t("reports.run.export_failed"), "error");
    } finally {
      setBusy(null);
    }
  };

  const insightsNav = entry.insights?.sub ?? null;
  const result = run.status === "ready" ? run.result : null;
  const pages = result ? pageCount(result.total, result.pageSize) : 1;

  return (
    <section className={styles.panel} aria-label={title}>
      <div className={styles.panelHead}>
        <div className={styles.panelTitle}>
          <DomainChip domain={entry.domain} />
          <div className={styles.titleBlock}>
            <h2>{title}</h2>
            <p>{t(entry.descriptionKey)}</p>
          </div>
        </div>
        <div className={styles.filterActions}>
          <button type="button" className={styles.btnSecondary} onClick={onBack}><ArrowLeft size={16} aria-hidden="true" className={styles.navIcon} />{t("reports.hub.back")}</button>
          <button type="button" className={styles.btnSecondary} aria-pressed={favourite} onClick={() => onToggleFavourite(entry)}>
            <Star size={16} aria-hidden="true" fill={favourite ? "currentColor" : "none"} />{t(favourite ? "reports.hub.favourite_remove" : "reports.hub.favourite_add")}
          </button>
          {insightsNav && onOpenInsights ? (
            <button type="button" className={styles.btnSecondary} onClick={() => onOpenInsights(insightsNav)}><ExternalLink size={16} aria-hidden="true" />{t("reports.hub.insights")}</button>
          ) : null}
        </div>
      </div>

      {pending ? (
        <div className={styles.empty} role="status">
          <strong>{t("reports.run.pending_title")}</strong>
          <span>{t("reports.run.pending_body")}</span>
        </div>
      ) : (
        <>
          <div className={styles.card}>
            <h3 className={styles.sectionTitle}>{t("reports.run.filters")}</h3>
            <ReportFilterBar filters={entry.filters} required={required} values={values} lookups={lookups} rangeInvalid={rangeInvalid} onChange={setValue} />
            <div className={styles.viewBar}>
              <FilledField as="select" compact className={styles.viewSelect} id="report-saved-view" label={t("reports.hub.saved_views")} value={selectedView}
                onChange={(event) => { setConfirmDelete(false); applyView(event.target.value); }}>
                <option value="">{t("reports.run.no_view")}</option>
                {viewsForReport.map((view) => <option key={view.id} value={view.id}>{view.name}</option>)}
              </FilledField>
              {viewName === null ? (
                <button type="button" className={styles.btnSecondary} onClick={() => setViewName("")} disabled={Object.keys(filters).length === 0}><Save size={16} aria-hidden="true" />{t("reports.run.save_view")}</button>
              ) : (
                <>
                  <FilledField compact className={styles.viewSelect} id="report-view-name" label={t("reports.run.view_name")} value={viewName} maxLength={REPORT_LIMITS.viewNameMax}
                    onChange={(event) => setViewName(event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") void saveView(); if (event.key === "Escape") setViewName(null); }} />
                  <button type="button" className={styles.btnPrimary} onClick={() => void saveView()} disabled={viewName.trim() === "" || busy === "view"}><Save size={16} aria-hidden="true" />{t("common.save")}</button>
                  <button type="button" className={styles.btnSecondary} onClick={() => setViewName(null)}>{t("common.cancel")}</button>
                </>
              )}
              {selectedView && !confirmDelete ? (
                <button type="button" className={styles.btnSecondary} onClick={() => setConfirmDelete(true)}><Trash2 size={16} aria-hidden="true" />{t("reports.run.delete_view")}</button>
              ) : null}
              {selectedView && confirmDelete ? (
                <>
                  <button type="button" className={styles.btnDanger} onClick={() => void removeView()} disabled={busy === "view"}><Trash2 size={16} aria-hidden="true" />{t("common.confirm")}</button>
                  <button type="button" className={styles.btnSecondary} onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</button>
                </>
              ) : null}
            </div>
            <div className={styles.filterActions}>
              <button type="button" className={styles.btnPrimary} disabled={!canRun} onClick={() => void execute(1, pageSize, filters)}>
                <Play size={16} aria-hidden="true" />{t(run.status === "loading" ? "reports.run.running" : "reports.run.run")}
              </button>
              <button type="button" className={styles.btnSecondary} onClick={() => { setValues(startValues(entry, {}, required)); setSelectedView(""); }}>{t("reports.run.clear")}</button>
              <div className={styles.exportBar} role="group" aria-label={t("reports.run.export")}>
                {REPORT_EXPORT_FORMATS.map((format) => (
                  <button key={format} type="button" className={styles.btnSecondary} disabled={!canRun || busy !== null} onClick={() => void download(format)}>
                    <Download size={16} aria-hidden="true" />{t(`reports.run.export_${format}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <OverflowTabs aria-label={title}>
            {(["results", "history"] as const).map((key) => (
              <button key={key} type="button" role="tab" aria-selected={tab === key} title={t(`reports.run.${key}`)} onClick={() => setTab(key)}>
                <span className={overflowTabLabelClass}>{t(`reports.run.${key}`)}</span>
              </button>
            ))}
          </OverflowTabs>

          {tab === "results" ? (
            <div className={styles.section} aria-live="polite">
              {run.status === "idle" ? <p className={styles.note}>{t("reports.run.not_run")}</p> : null}
              {run.status === "loading" ? (
                <div role="status" aria-busy="true">
                  <span className={styles.srOnly}>{t("reports.hub.loading")}</span>
                  <div className={styles.skeleton} /><div className={styles.skeleton} /><div className={styles.skeleton} />
                </div>
              ) : null}
              {run.status === "error" ? (
                <div className={styles.errorNote} role="alert">
                  <span>{run.message}</span>
                  <button type="button" className={`${styles.btnSecondary} ${styles.small}`} disabled={missingRequired || rangeInvalid} onClick={() => void execute(1, pageSize, filters)}><RefreshCw size={14} aria-hidden="true" />{t("reports.hub.retry")}</button>
                </div>
              ) : null}
              {result ? (
                <>
                  <div className={styles.cardMeta}>
                    <span className={`${styles.badge} ${styles.toneInfo}`}>{t(`reports.hub.scope_${result.scope}`)}</span>
                    <span className={styles.muted}>{t("reports.run.total", { count: result.total })}</span>
                    <span className={styles.muted}>{t("reports.run.generated", { time: new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(result.generatedAt)) })}</span>
                  </div>
                  {result.rows.length === 0 ? (
                    <div className={styles.empty} role="status">
                      <strong>{t(entry.emptyKey, t("reports.run.no_rows"))}</strong>
                      <span>{t("reports.run.no_rows_hint")}</span>
                    </div>
                  ) : (
                    <ReportResultTable columns={result.columns} rows={result.rows} caption={title} />
                  )}
                  <div className={styles.pager}>
                    <FilledField as="select" compact className={styles.pageSize} id="report-page-size" label={t("reports.run.page_size")} value={String(pageSize)}
                      onChange={(event) => { const size = Number(event.target.value); setPageSize(size); if (run.status === "ready") void execute(1, size, run.applied); }}>
                      {PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
                    </FilledField>
                    <div className={styles.pagerControls}>
                      <button type="button" className={`${styles.btnSecondary} ${styles.small}`} disabled={result.page <= 1 || run.status !== "ready"} aria-label={t("reports.run.previous")} title={t("reports.run.previous")}
                        onClick={() => void execute(result.page - 1, result.pageSize, run.status === "ready" ? run.applied : filters)}><ChevronLeft size={16} aria-hidden="true" className={styles.navIcon} /></button>
                      <span className={styles.muted}>{t("reports.run.page_of", { page: result.page, pages })}</span>
                      <button type="button" className={`${styles.btnSecondary} ${styles.small}`} disabled={result.page >= pages || run.status !== "ready"} aria-label={t("reports.run.next")} title={t("reports.run.next")}
                        onClick={() => void execute(result.page + 1, result.pageSize, run.status === "ready" ? run.applied : filters)}><ChevronRight size={16} aria-hidden="true" className={styles.navIcon} /></button>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          ) : (
            <div className={styles.section}>
              {historyForReport.length === 0 ? (
                <div className={styles.empty} role="status"><span>{t("reports.run.no_history")}</span></div>
              ) : (
                <ul className={styles.rowList}>
                  {historyForReport.map((item) => (
                    <li key={item.id} className={styles.rowItem}>
                      <div className={styles.rowMain}>
                        <span className={styles.rowTitle}>{t(`reports.hub.kind_${item.kind}`)}{item.format ? ` · ${t(`reports.run.export_${item.format}`)}` : ""}</span>
                        <span className={styles.rowSub}>
                          {new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt))} · {t("reports.hub.rows_count", { count: item.rowCount })}
                        </span>
                      </div>
                      <button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={() => { setValues(startValues(entry, item.filters, required)); setSelectedView(""); }}>{t("reports.run.use_filters")}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
