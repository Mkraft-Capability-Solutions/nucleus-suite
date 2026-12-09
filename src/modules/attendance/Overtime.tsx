"use client";

import { missingText } from "@/lib/display/missing";
import { useState } from "react";
import { Check, Search, Tag, Timer } from "lucide-react";
import { Button, EmptyState, ErrorState, Input, Panel, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useOvertime, type OvertimeEntry } from "./data";
import { dayLabel, hm, hoursLabel, humanise } from "./format";
import { useAtt } from "./i18n";
import { FilterPills, PersonCell, StatStrip, Stacked, StatusBadge } from "./shared";
import OvertimeDecision from "./OvertimeDecision";
import styles from "./Attendance.module.css";

type Filter = "pending_approval" | "approved" | "settled" | "all";


const isSettled = (row: OvertimeEntry) => row.status === "tagged_to_run" || row.status === "paid";

export default function Overtime({ canDecide }: { canDecide: boolean }) {
  const { t, locale } = useAtt("Overtime");
  const overtime = useOvertime();
  const [filter, setFilter] = useState<Filter>("pending_approval");
  const [query, setQuery] = useState("");
  const [acting, setActing] = useState<{ entry: OvertimeEntry; mode: "approve" | "tag" } | null>(null);
  const rows = overtime.data ?? [];
  const needle = query.trim().toLowerCase();
  const inFilter = (row: OvertimeEntry) => filter === "all" || (filter === "settled" ? isSettled(row) : row.status === filter);
  const shown = rows.filter(inFilter).filter((row) => !needle || `${row.employee_name} ${row.employee_code} ${row.pay_run ?? ""}`.toLowerCase().includes(needle));
  const pending = rows.filter((row) => row.status === "pending_approval");

  return (
    <div className={styles.section}>
      <StatStrip label={t("strip_aria")} items={[
        { label: t("s_awaiting"), value: pending.length, note: hoursLabel(pending.reduce((total, row) => total + (row.overtime_minutes ?? 0), 0), locale) },
        { label: t("s_approved"), value: rows.filter((row) => row.status === "approved").length },
        { label: t("s_in_run"), value: rows.filter(isSettled).length },
      ]} />
      <div className={styles.toolbar}>
        <FilterPills label={t("filter_aria")} value={filter} onChange={setFilter} options={[
          { value: "pending_approval", label: t("f_pending"), count: pending.length }, { value: "approved", label: t("f_approved") },
          { value: "settled", label: t("f_settled") }, { value: "all", label: t("f_all") },
        ]} />
        <div className={ui.searchBox}><Search aria-hidden="true" /><Input type="search" aria-label={t("search_aria")} placeholder={t("search_ph")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      </div>
      <Panel flush>
        {overtime.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(overtime.error)} onRetry={() => void overtime.mutate()} /></div>
          : !overtime.data ? <SkeletonRows rows={4} columns={6} />
            : shown.length === 0 ? <EmptyState icon={Timer} title={rows.length ? t("nothing_matches") : t("empty_title")}>{t("empty_body")}</EmptyState>
              : (
                <PagedRows<OvertimeEntry> rows={shown}>
                  {(pageRows, pager) => (
                    <>
                      <div className={ui.tableWrap}>
                        <table className={ui.table}>
                          <thead><tr><th>{t("th_employee")}</th><th>{t("th_day")}</th><th className={ui.numeric}>{t("th_overtime")}</th><th className={styles.hideSm}>{t("th_rate")}</th><th className={styles.hideSm}>{t("th_pay_run")}</th><th>{t("th_status")}</th>{canDecide && <th aria-label={t("th_action")} />}</tr></thead>
                          <tbody>
                            {pageRows.map((row) => (
                              <tr key={row.id}>
                                <td><PersonCell name={row.employee_name} code={row.employee_code} /></td>
                                <td className={ui.nowrap}><Stacked main={dayLabel(row.date, locale)} sub={row.day_type ? humanise(row.day_type) : undefined} /></td>
                                <td className={ui.numeric}><Stacked main={row.overtime_label || hm(row.overtime_minutes)} sub={row.overtime_minutes_raw !== null && row.overtime_minutes !== null && row.overtime_minutes_raw !== row.overtime_minutes ? t("of_raw", { raw: hm(row.overtime_minutes_raw) }) : undefined} /></td>
                                <td className={styles.hideSm}>{row.multiplier ? t("rate_x", { rate: row.multiplier }) : missingText(locale)}</td>
                                <td className={cx(styles.hideSm, ui.nowrap)}>{row.pay_run ?? <span className={ui.muted}>{t("not_tagged")}</span>}</td>
                                <td><Stacked main={<StatusBadge status={row.status} />} sub={row.approved_by ? t("by_approver", { name: row.approved_by }) : undefined} /></td>
                                {canDecide && (
                                  <td className={styles.rowActions}>
                                    {row.status === "pending_approval" && <Button intent="success" size="sm" icon={Check} onClick={() => setActing({ entry: row, mode: "approve" })}>{t("approve")}</Button>}
                                    {row.status === "approved" && <Button size="sm" icon={Tag} onClick={() => setActing({ entry: row, mode: "tag" })}>{t("tag_run")}</Button>}
                                  </td>
                                )}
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
      {acting && <OvertimeDecision entry={acting.entry} mode={acting.mode} onClose={() => setActing(null)} onSaved={() => { setActing(null); void overtime.mutate(); }} />}
    </div>
  );
}
