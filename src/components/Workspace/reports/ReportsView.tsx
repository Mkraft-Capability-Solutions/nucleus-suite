"use client";

import { useMemo, useRef, useState } from "react";
import { Clock, RefreshCw, Search, Star } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { useHRMS } from "@/context/HRMSContext";
import { useTranslation } from "@/context/I18nContext";
import { NavPageTitle } from "@/lib/nav-page-title";
import { REPORT_DOMAINS, type ReportDomain, type ReportFilters } from "@/lib/reports/types";
import { useResource } from "../attendance/useResource";
import ReportCard from "./ReportCard";
import ReportRunPanel from "./ReportRunPanel";
import { CATALOG_PATH, LIBRARY_STATE_PATH, setFavouriteRequest, type CatalogItem, type LibraryState } from "./reportsApi";
import styles from "./ReportsView.module.css";

type Props = { activeSubFeature?: string; onOpenNav?: (navId: string) => void };
type Toast = (title: string, message: string, type?: "success" | "error" | "info" | "warning") => void;
type Opened = { id: string; filters: ReportFilters; nonce: number };

/** Navigation item (menu screen) to the report areas it shows: the hub shows all, a module entry shows its own. */
const SUB_FEATURE_TABS: Record<string, readonly ReportDomain[]> = {
  reports_hub: REPORT_DOMAINS,
  reports_people: ["people"],
  reports_time: ["attendance_time"],
  reports_leave: ["leave"],
  reports_payroll: ["payroll", "statutory"],
  reports_hiring: ["recruitment", "talent"],
};
const DEFAULT_REPORT_VIEW = "reports_hub";
const RECENT_LIMIT = 5;
const SKELETON_CARDS = 6;

/**
 * Report library: the hub (every area) and each module's Reports entry (its own areas), one screen over one registry.
 * Catalogue, favourites, run history and saved views come from /api/v1/reports (RBAC filtered on the server); the
 * Insights dashboards stay where they are and are linked from the reports they pair with.
 */
export default function ReportsView({ activeSubFeature = DEFAULT_REPORT_VIEW, onOpenNav }: Props) {
  const { t } = useTranslation();
  const { showToast } = (useHRMS() ?? {}) as { showToast?: Toast };
  const scope: readonly ReportDomain[] = SUB_FEATURE_TABS[activeSubFeature] ?? REPORT_DOMAINS;
  const isHub = scope.length === REPORT_DOMAINS.length;
  const catalog = useResource<CatalogItem[]>(CATALOG_PATH, t("reports.hub.load_failed"));
  const library = useResource<LibraryState>(LIBRARY_STATE_PATH, t("reports.hub.load_failed"));
  const [query, setQuery] = useState("");
  const [domain, setDomain] = useState<ReportDomain | "all">("all");
  const [opened, setOpened] = useState<Opened | null>(null);
  const openCount = useRef(0);
  const [favouriteOverride, setFavouriteOverride] = useState<Readonly<Record<string, boolean>>>({});

  const entries = useMemo(() => (catalog.state.status === "ready" ? catalog.state.data.filter((entry) => scope.includes(entry.domain)) : []), [catalog.state, scope]);
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries]);
  const isFavourite = (entry: CatalogItem) => favouriteOverride[entry.id] ?? entry.favourite;
  const state = library.state.status === "ready" ? library.state.data : null;

  const needle = query.trim().toLowerCase();
  const visible = entries.filter((entry) => (domain === "all" || entry.domain === domain)
    && (needle === "" || `${t(entry.titleKey)} ${t(entry.descriptionKey)}`.toLowerCase().includes(needle)));
  const grouped = REPORT_DOMAINS.filter((area) => visible.some((entry) => entry.domain === area)).map((area) => ({ area, items: visible.filter((entry) => entry.domain === area) }));
  const favourites = visible.filter(isFavourite);
  const recent = (state?.recentRuns ?? []).filter((run, index, all) => byId.has(run.reportId) && all.findIndex((other) => other.reportId === run.reportId) === index).slice(0, RECENT_LIMIT);
  const views = (state?.savedViews ?? []).filter((view) => byId.has(view.reportId));

  const open = (id: string, filters: ReportFilters = {}) => setOpened({ id, filters, nonce: ++openCount.current });
  const toggleFavourite = async (entry: CatalogItem) => {
    const next = !isFavourite(entry);
    setFavouriteOverride((current) => ({ ...current, [entry.id]: next }));
    try {
      await setFavouriteRequest(entry.id, next, t("reports.hub.favourite_failed"));
    } catch (error) {
      setFavouriteOverride((current) => ({ ...current, [entry.id]: !next }));
      showToast?.(t(entry.titleKey), error instanceof Error ? error.message : t("reports.hub.favourite_failed"), "error");
    }
  };

  const areaTitle = scope.map((area) => t(`reports.domains.${area}`)).join(" / ");
  const opening = opened ? byId.get(opened.id) : undefined;

  const card = (entry: CatalogItem) => (
    <ReportCard key={entry.id} entry={entry} favourite={isFavourite(entry)} onOpen={(item) => open(item.id)} onToggleFavourite={(item) => void toggleFavourite(item)} onOpenInsights={onOpenNav} />
  );

  return (
    <div className={styles.screen}>
      {opening && opened ? (
        <ReportRunPanel key={`${opened.id}-${opened.nonce}`} entry={opening} favourite={isFavourite(opening)} initialFilters={opened.filters}
          lookups={state?.lookups ?? null} views={state?.savedViews ?? []} history={state?.recentRuns ?? []}
          onBack={() => setOpened(null)} onToggleFavourite={(item) => void toggleFavourite(item)} onLibraryChanged={library.reload} onOpenInsights={onOpenNav} />
      ) : (
        <>
          <div className={styles.header}>
            <div className={styles.titleBlock}>
              <h2><NavPageTitle fallback={isHub ? t("reports.hub.title") : t("reports.hub.module_title", { area: areaTitle })} /></h2>
              <p>{isHub ? t("reports.hub.subtitle") : t("reports.hub.module_subtitle")}</p>
            </div>
          </div>

          <div className={styles.toolbar}>
            <FilledField compact className={styles.toolbarField} id="reports-search" type="search" label={t("reports.hub.search")} value={query} onChange={(event) => setQuery(event.target.value)}
              endAdornment={<Search size={16} aria-hidden="true" />} />
            {scope.length > 1 ? (
              <FilledField as="select" compact className={styles.toolbarSelect} id="reports-domain" label={t("reports.hub.domain")} value={domain} onChange={(event) => setDomain(event.target.value as ReportDomain | "all")}>
                <option value="all">{t("reports.hub.all_domains")}</option>
                {scope.map((area) => <option key={area} value={area}>{t(`reports.domains.${area}`)}</option>)}
              </FilledField>
            ) : null}
          </div>

          {catalog.state.status === "error" ? (
            <div className={styles.errorNote} role="alert">
              <span>{catalog.state.message}</span>
              <button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={catalog.reload}><RefreshCw size={14} aria-hidden="true" />{t("reports.hub.retry")}</button>
            </div>
          ) : null}

          {catalog.state.status === "loading" || catalog.state.status === "idle" ? (
            <div className={styles.grid} role="status" aria-busy="true">
              <span className={styles.srOnly}>{t("reports.hub.loading")}</span>
              {Array.from({ length: SKELETON_CARDS }, (_, index) => <div key={index} className={styles.skeletonCard} />)}
            </div>
          ) : null}

          {catalog.state.status === "ready" && entries.length === 0 ? (
            <div className={styles.empty} role="status"><span>{t("reports.hub.no_reports")}</span></div>
          ) : null}

          {catalog.state.status === "ready" && entries.length > 0 ? (
            <>
              {favourites.length > 0 ? (
                <section className={styles.section} aria-label={t("reports.hub.favourites")}>
                  <div className={styles.sectionHead}><h3 className={styles.sectionTitle}><Star size={16} aria-hidden="true" />{t("reports.hub.favourites")}</h3></div>
                  <div className={styles.grid}>{favourites.map(card)}</div>
                </section>
              ) : null}

              {recent.length > 0 ? (
                <section className={styles.section} aria-label={t("reports.hub.recent")}>
                  <div className={styles.sectionHead}><h3 className={styles.sectionTitle}><Clock size={16} aria-hidden="true" />{t("reports.hub.recent")}</h3></div>
                  <ul className={styles.rowList}>
                    {recent.map((run) => {
                      const entry = byId.get(run.reportId);
                      return entry ? (
                        <li key={run.id} className={styles.rowItem}>
                          <div className={styles.rowMain}>
                            <span className={styles.rowTitle}>{t(entry.titleKey)}</span>
                            <span className={styles.rowSub}>{t(`reports.hub.kind_${run.kind}`)} · {t("reports.hub.rows_count", { count: run.rowCount })}</span>
                          </div>
                          <button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={() => open(run.reportId, run.filters)}>{t("reports.hub.open")}</button>
                        </li>
                      ) : null;
                    })}
                  </ul>
                </section>
              ) : null}

              {views.length > 0 ? (
                <section className={styles.section} aria-label={t("reports.hub.saved_views")}>
                  <div className={styles.sectionHead}><h3 className={styles.sectionTitle}>{t("reports.hub.saved_views")}</h3></div>
                  <ul className={styles.rowList}>
                    {views.map((view) => {
                      const entry = byId.get(view.reportId);
                      return entry ? (
                        <li key={view.id} className={styles.rowItem}>
                          <div className={styles.rowMain}>
                            <span className={styles.rowTitle}>{view.name}</span>
                            <span className={styles.rowSub}>{t(entry.titleKey)}</span>
                          </div>
                          <button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={() => open(view.reportId, view.filters)}>{t("reports.hub.open")}</button>
                        </li>
                      ) : null;
                    })}
                  </ul>
                </section>
              ) : null}

              {grouped.length === 0 ? (
                <div className={styles.empty} role="status"><span>{t("reports.hub.no_results")}</span></div>
              ) : grouped.map(({ area, items }) => (
                <section key={area} className={styles.section} aria-label={t(`reports.domains.${area}`)}>
                  <div className={styles.sectionHead}>
                    <h3 className={styles.sectionTitle}>{t(`reports.domains.${area}`)}</h3>
                    <span className={styles.sectionCount}>{items.length}</span>
                  </div>
                  <div className={styles.grid}>{items.map(card)}</div>
                </section>
              ))}
            </>
          ) : null}

          {library.state.status === "error" ? <p className={styles.note} role="status">{library.state.message}</p> : null}
        </>
      )}
    </div>
  );
}
