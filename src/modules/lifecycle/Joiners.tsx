"use client";

import { missingText } from "@/lib/display/missing";
import { useState, type CSSProperties } from "react";
import { Search, UserPlus } from "lucide-react";
import { Avatar, Badge, Button, EmptyState, ErrorState, Input, Panel, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { FilterPills, StatStrip, useLc } from "./shared";
import { useJoiners, type Joiner } from "./data";
import { JoinerDrawer } from "./JoinerDrawer";
import { UPCOMING_DAYS, addDays, isOpenJoiner, joinerState, progress, todayIso } from "./format";
import styles from "./Lifecycle.module.css";

type Filter = "open" | "ready" | "all";

const fullName = (joiner: Joiner) => `${joiner.employee.firstName} ${joiner.employee.lastName}`.trim();

/** New joiners and their onboarding checklists. */
export default function Joiners({ canManage, scope, onStart }: { canManage: boolean; scope: ((employeeId: string) => boolean) | null; onStart: () => void }) {
  const { tr, common, date, number } = useLc("joiners");
  const joiners = useJoiners();
  const [filter, setFilter] = useState<Filter>("open");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const all = (joiners.data ?? []).filter((row) => !scope || scope(row.employeeId));
  const needle = query.trim().toLowerCase();
  const rows = all
    .filter((row) => filter === "all" || (filter === "ready" ? !isOpenJoiner(row) : isOpenJoiner(row)))
    .filter((row) => !needle || `${row.employee.firstName} ${row.employee.lastName} ${row.employee.code} ${row.employee.department}`.toLowerCase().includes(needle));
  const open = all.find((row) => row.id === openId) ?? null;
  const today = todayIso();
  const limit = addDays(today, UPCOMING_DAYS);

  return (
    <div className={styles.section}>
      <StatStrip label={tr("stats_aria")} items={[
        { label: tr("stat_open"), value: number(all.filter(isOpenJoiner).length) },
        { label: tr("stat_upcoming", { days: UPCOMING_DAYS }), value: number(all.filter((row) => row.employee.joiningDate && row.employee.joiningDate >= today && row.employee.joiningDate <= limit).length) },
        { label: tr("stat_outstanding"), value: number(all.reduce((total, row) => total + row.tasks.filter((task) => task.required && task.status !== "done").length, 0)) },
        { label: tr("stat_completed"), value: number(all.filter((row) => !isOpenJoiner(row)).length) },
      ]} />
      <div className={styles.toolbar}>
        <FilterPills label={tr("filter_aria")} value={filter} onChange={setFilter} options={[{ value: "open", label: tr("filter_open") }, { value: "ready", label: tr("filter_ready") }, { value: "all", label: tr("filter_all") }]} />
        <div className={styles.toolbarEnd}>
          <div className={cx(ui.searchBox, styles.searchField)}><Search aria-hidden="true" /><Input type="search" aria-label={tr("search_aria")} placeholder={tr("search_placeholder")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
          {canManage && <Button variant="primary" icon={UserPlus} onClick={onStart}>{tr("start")}</Button>}
        </div>
      </div>
      <Panel flush fill>
        {joiners.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(joiners.error)} onRetry={() => void joiners.mutate()} /></div>
          : !joiners.data ? <SkeletonRows rows={4} columns={5} />
            : rows.length === 0 ? (
              <EmptyState icon={UserPlus} title={all.length ? tr("none_match") : tr("empty_title")} action={canManage && !all.length ? <Button variant="primary" icon={UserPlus} onClick={onStart}>{tr("start")}</Button> : undefined}>
                {tr("empty_body")}
              </EmptyState>
            ) : (
              <PagedRows<Joiner> rows={rows}>
                {(pageRows, pager) => (
                  <>
                    <div className={ui.tableWrap}>
                      <table className={ui.table}>
                        <thead><tr><th>{tr("col_joiner")}</th><th className={styles.hideSm}>{tr("col_department")}</th><th>{tr("col_joining")}</th><th>{tr("col_checklist")}</th><th>{tr("col_status")}</th></tr></thead>
                        <tbody>
                          {pageRows.map((row) => {
                            const name = fullName(row);
                            const state = joinerState(row);
                            return (
                              <tr key={row.id} className={ui.rowClickable} onClick={() => setOpenId(row.id)}>
                                <td>
                                  <button type="button" className={styles.personButton} onClick={(event) => { event.stopPropagation(); setOpenId(row.id); }}>
                                    <Avatar name={name} size={28} />
                                    <span className={styles.person}><span className={styles.personName}>{name}</span><span className={styles.personCode}>{row.employee.code} · {row.employee.designation || missingText()}</span></span>
                                  </button>
                                </td>
                                <td className={styles.hideSm}>{row.employee.department || missingText()}</td>
                                <td className={ui.nowrap}>{date(row.employee.joiningDate)}</td>
                                <td>
                                  <span className={styles.progress}>
                                    <span className={styles.progressBar} aria-hidden="true"><span className={styles.progressFill} style={{ "--share": `${progress(row)}%` } as CSSProperties} /></span>
                                    <span>{row.total ? tr("steps_done", { done: row.done, total: row.total }) : tr("no_steps")}</span>
                                  </span>
                                </td>
                                <td><Badge tone={state.tone}>{common(`state_${state.key}`)}</Badge></td>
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
      {open && <JoinerDrawer joiner={open} canManage={canManage} onClose={() => setOpenId(null)} onChanged={() => void joiners.mutate()} />}
    </div>
  );
}
