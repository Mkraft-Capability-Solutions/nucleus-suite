"use client";

import { missingText } from "@/lib/display/missing";
import { useState } from "react";
import { AlertTriangle, Search } from "lucide-react";
import { Badge, Button, EmptyState, ErrorState, Input, Panel, SkeletonRows, cx, ui, type Tone } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useExceptions, type AttendanceException } from "./data";
import { dayLabel, humanise } from "./format";
import { useAtt } from "./i18n";
import { FilterPills, PersonCell, Stacked, StatusBadge } from "./shared";
import ResolveException from "./ResolveException";
import styles from "./Attendance.module.css";

type Filter = "open" | "proposed" | "closed" | "all";

/** Days after which an open exception is shown as overdue. */
const OVERDUE_DAYS = 3;

const SEVERITY_TONE: Record<string, Tone> = { critical: "danger", high: "danger", major: "warning", medium: "warning", low: "neutral", minor: "neutral" };

const inFilter = (row: AttendanceException, state: Filter) => state === "all" || (state === "closed" ? row.status === "resolved" || row.status === "rejected" : row.status === state);

export default function Exceptions({ canDecide }: { canDecide: boolean }) {
  const { t, locale } = useAtt("Exceptions");
  const exceptions = useExceptions();
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");
  const [resolving, setResolving] = useState<AttendanceException | null>(null);
  const rows = exceptions.data ?? [];
  const needle = query.trim().toLowerCase();
  const count = (state: Filter) => rows.filter((row) => inFilter(row, state)).length;
  const shown = rows
    .filter((row) => inFilter(row, filter))
    .filter((row) => !needle || `${row.employee_name} ${row.employee_code} ${row.kind} ${row.detail} ${row.exception_reference}`.toLowerCase().includes(needle));

  return (
    <div className={styles.section}>
      <div className={styles.toolbar}>
        <FilterPills label={t("filter_aria")} value={filter} onChange={setFilter} options={[
          { value: "open", label: t("f_open"), count: count("open") }, { value: "proposed", label: t("f_proposed"), count: count("proposed") },
          { value: "closed", label: t("f_closed") }, { value: "all", label: t("f_all") },
        ]} />
        <div className={ui.searchBox}><Search aria-hidden="true" /><Input type="search" aria-label={t("search_aria")} placeholder={t("search_ph")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      </div>
      <Panel flush>
        {exceptions.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(exceptions.error)} onRetry={() => void exceptions.mutate()} /></div>
          : !exceptions.data ? <SkeletonRows rows={4} columns={6} />
            : shown.length === 0 ? <EmptyState icon={AlertTriangle} title={rows.length ? t("nothing_matches") : t("empty_title")}>{t("empty_body")}</EmptyState>
              : (
                <PagedRows<AttendanceException> rows={shown}>
                  {(pageRows, pager) => (
                    <>
                      <div className={ui.tableWrap}>
                        <table className={ui.table}>
                          <thead><tr><th>{t("th_employee")}</th><th>{t("th_day")}</th><th>{t("th_exception")}</th><th className={styles.hideSm}>{t("th_proposal")}</th><th className={ui.numeric}>{t("th_age")}</th><th>{t("th_status")}</th>{canDecide && <th aria-label={t("th_action")} />}</tr></thead>
                          <tbody>
                            {pageRows.map((row) => (
                              <tr key={row.id}>
                                <td><PersonCell name={row.employee_name} code={row.employee_code} /></td>
                                <td className={ui.nowrap}>{dayLabel(row.date, locale)}</td>
                                <td>
                                  <span className={styles.inlineBadges}>{humanise(row.kind)}{row.severity && <Badge tone={SEVERITY_TONE[row.severity.toLowerCase()] ?? "neutral"}>{humanise(row.severity)}</Badge>}</span>
                                  {row.detail && <span className={styles.sub}>{row.detail}</span>}
                                </td>
                                <td className={cx(styles.hideSm, styles.reason)}>{row.proposal ?? <span className={ui.muted}>{t("none")}</span>}</td>
                                <td className={cx(ui.numeric, row.age_days !== null && row.age_days > OVERDUE_DAYS && styles["text-danger"])}>{row.age_days === null ? missingText(locale) : row.age_days < 0 ? t("upcoming") : t("age_days", { count: row.age_days })}</td>
                                <td><Stacked main={<StatusBadge status={row.status} />} sub={row.resolution_action ? humanise(row.resolution_action) : undefined} /></td>
                                {canDecide && <td className={styles.rowActions}>{(row.status === "open" || row.status === "proposed") && <Button size="sm" onClick={() => setResolving(row)}>{t("resolve")}</Button>}</td>}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {pager}
                    </>
                  )}
                </PagedRows>
              )}
      </Panel>
      {resolving && <ResolveException exception={resolving} onClose={() => setResolving(null)} onSaved={() => { setResolving(null); void exceptions.mutate(); }} />}
    </div>
  );
}
