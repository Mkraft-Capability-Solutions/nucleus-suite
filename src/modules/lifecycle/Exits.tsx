"use client";

import { missingText } from "@/lib/display/missing";
import { useState, type CSSProperties } from "react";
import { DoorOpen, Search } from "lucide-react";
import { Avatar, Badge, Button, EmptyState, ErrorState, Input, Panel, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { FilterPills, StatStrip, useLc } from "./shared";
import { groupCases, useClearance, type ExitCase } from "./data";
import { UPCOMING_DAYS, daysUntil, exitState } from "./format";
import { ExitDrawer } from "./ExitDrawer";
import styles from "./Lifecycle.module.css";

type Filter = "open" | "settled" | "all";

/** Leavers, their no-dues clearance and full & final settlement. */
export default function Exits({ canManage, canSettle, onStart }: { canManage: boolean; canSettle: boolean; onStart: () => void }) {
  const { tr, common, date, number } = useLc("exits");
  const clearance = useClearance();
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const cases = groupCases(clearance.data ?? []);
  const needle = query.trim().toLowerCase();
  const rows = cases
    .filter((entry) => filter === "all" || (filter === "settled" ? entry.settledCase : !entry.settledCase))
    .filter((entry) => !needle || `${entry.leaverName} ${entry.leaverCode}`.toLowerCase().includes(needle));
  const open = cases.find((entry) => entry.caseId === openId) ?? null;
  const openCases = cases.filter((entry) => !entry.settledCase);

  return (
    <div className={styles.section}>
      <StatStrip label={tr("stats_aria")} items={[
        { label: tr("stat_open"), value: number(openCases.length) },
        { label: tr("stat_upcoming", { days: UPCOMING_DAYS }), value: number(openCases.filter((entry) => { const days = daysUntil(entry.lastWorkingDay); return days !== null && days >= 0 && days <= UPCOMING_DAYS; }).length) },
        { label: tr("stat_items_open"), value: number(openCases.reduce((total, entry) => total + entry.items.length - entry.settled, 0)) },
        { label: tr("stat_ready"), value: number(openCases.filter((entry) => entry.items.length > 0 && entry.settled === entry.items.length).length) },
      ]} />
      <div className={styles.toolbar}>
        <FilterPills label={tr("filter_aria")} value={filter} onChange={setFilter} options={[{ value: "open", label: tr("filter_open") }, { value: "settled", label: tr("filter_settled") }, { value: "all", label: tr("filter_all") }]} />
        <div className={styles.toolbarEnd}>
          <div className={cx(ui.searchBox, styles.searchField)}><Search aria-hidden="true" /><Input type="search" aria-label={tr("search_aria")} placeholder={tr("search_placeholder")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
          {canManage && <Button variant="primary" icon={DoorOpen} onClick={onStart}>{tr("start")}</Button>}
        </div>
      </div>
      <Panel flush fill>
        {clearance.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(clearance.error)} onRetry={() => void clearance.mutate()} /></div>
          : !clearance.data ? <SkeletonRows rows={4} columns={5} />
            : rows.length === 0 ? <EmptyState icon={DoorOpen} title={cases.length ? tr("none_match") : tr("empty_title")}>{tr("empty_body")}</EmptyState>
              : (
                <PagedRows<ExitCase> rows={rows}>
                  {(pageRows, pager) => (
                    <>
                      <div className={ui.tableWrap}>
                        <table className={ui.table}>
                          <thead><tr><th>{tr("col_leaver")}</th><th>{tr("col_last_day")}</th><th>{tr("col_clearance")}</th><th>{tr("col_status")}</th></tr></thead>
                          <tbody>
                            {pageRows.map((entry) => {
                              const state = exitState({ settledCase: entry.settledCase, items: entry.items.length, settled: entry.settled, blockingOpen: entry.blockingOpen });
                              const days = daysUntil(entry.lastWorkingDay);
                              const share = entry.items.length ? Math.round((entry.settled / entry.items.length) * 100) : 0;
                              return (
                                <tr key={entry.caseId} className={ui.rowClickable} onClick={() => setOpenId(entry.caseId)}>
                                  <td>
                                    <button type="button" className={styles.personButton} onClick={(event) => { event.stopPropagation(); setOpenId(entry.caseId); }}>
                                      <Avatar name={entry.leaverName ?? missingText()} size={28} />
                                      <span className={styles.person}><span className={styles.personName}>{entry.leaverName ?? missingText()}</span><span className={styles.personCode}>{entry.leaverCode}</span></span>
                                    </button>
                                  </td>
                                  <td className={ui.nowrap}>
                                    <span className={styles.stacked}><span>{date(entry.lastWorkingDay)}</span>
                                      {days !== null && !entry.settledCase && <span className={days < 0 ? styles.warnText : styles.sub}>{days === 0 ? tr("today") : days > 0 ? tr("in_days", { count: days }) : tr("days_ago", { count: -days })}</span>}</span>
                                  </td>
                                  <td>
                                    <span className={styles.progress}>
                                      <span className={styles.progressBar} aria-hidden="true"><span className={styles.progressFill} style={{ "--share": `${share}%` } as CSSProperties} /></span>
                                      <span>{tr("items_done", { done: entry.settled, total: entry.items.length })}</span>
                                    </span>
                                  </td>
                                  <td><Badge tone={state.tone}>{common(`exit_${state.key}`)}</Badge></td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {pager}
                    </>
                  )}
                </PagedRows>
              )}
      </Panel>
      {open && <ExitDrawer entry={open} canManage={canManage} canSettle={canSettle} onClose={() => setOpenId(null)} onChanged={() => void clearance.mutate()} />}
    </div>
  );
}
