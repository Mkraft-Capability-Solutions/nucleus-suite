"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, Palmtree } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { PagedRows } from "@/components/Common/usePagedRows";
import { Badge, Button, EmptyState, ErrorState, IconButton, Panel, SkeletonRows, ui } from "@/design/redesign/ui";
import { userErrorMessage } from "@/lib/errors/user-message";
import { PersonCell, StatStrip, Stacked } from "./shared";
import { useRegister, type RegisterRow } from "./data";
import { LEAVE_NS, isPending, isoToday, leaveName, monthLabel, monthOf, monthRange, overlaps, rangeLabel, requestState, shiftMonth, type Month } from "./format";
import styles from "./Leave.module.css";

const NS = "modules.Leave.WhosAway";
/** Names listed under "away today". */
const NAMES_SHOWN = 3;

/** Approved and requested leave in a month, for planning cover. Managers see their reporting line. */
export default function WhosAway({ scope }: { scope: Set<string> | null }) {
  const { t, locale } = useTranslation();
  const current = monthOf(new Date());
  const [month, setMonth] = useState<Month>(current);
  const register = useRegister();
  const range = monthRange(month);
  const today = isoToday();
  const rows = (register.data ?? [])
    .filter((row) => !scope || scope.has(row.employee_id))
    .filter((row) => row.raw_status === "approved" || isPending(row.raw_status))
    .filter((row) => overlaps(row.starts_on, row.actual_return_date ?? row.ends_on, range.from, range.to))
    .sort((a, b) => (a.starts_on ?? "").localeCompare(b.starts_on ?? ""));
  const awayToday = rows.filter((row) => row.raw_status === "approved" && overlaps(row.starts_on, row.actual_return_date ?? row.ends_on, today, today));
  const isCurrent = month.year === current.year && month.month === current.month;
  const title = monthLabel(month, locale);

  return (
    <div className={styles.section}>
      <div className={styles.toolbar}>
        <div className={styles.monthNav}>
          <IconButton label={t(NS, "previous")} icon={ChevronLeft} variant="ghost" onClick={() => setMonth((value) => shiftMonth(value, -1))} />
          <h3 className={styles.monthTitle} aria-live="polite">{title}</h3>
          <IconButton label={t(NS, "next")} icon={ChevronRight} variant="ghost" onClick={() => setMonth((value) => shiftMonth(value, 1))} />
          {!isCurrent && <Button size="sm" variant="ghost" onClick={() => setMonth(current)}>{t(NS, "this_month")}</Button>}
        </div>
      </div>
      <StatStrip label={t(NS, "strip_label")} items={[
        { label: t(NS, "away_today"), value: awayToday.length, note: awayToday.slice(0, NAMES_SHOWN).map((row) => row.employee_name).filter(Boolean).join(", ") || undefined },
        { label: t(NS, "approved_in", { month: monthLabel(month, locale, "name") }), value: rows.filter((row) => row.raw_status === "approved").length },
        { label: t(NS, "awaiting"), value: rows.filter((row) => isPending(row.raw_status)).length },
      ]} />
      <Panel flush fill>
        {register.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(register.error)} onRetry={() => void register.mutate()} /></div>
          : !register.data ? <SkeletonRows rows={5} columns={5} />
            : rows.length === 0 ? <EmptyState icon={Palmtree} title={t(NS, "nobody", { month: title })} />
              : (
                <PagedRows<RegisterRow> rows={rows}>
                  {(pageRows, pager) => (
                    <>
                      <div className={ui.tableWrap}>
                        <table className={ui.table}>
                          <thead><tr><th>{t(LEAVE_NS, "col_employee")}</th><th>{t(LEAVE_NS, "col_leave")}</th><th>{t(LEAVE_NS, "col_dates")}</th><th className={ui.numeric}>{t(LEAVE_NS, "col_days")}</th><th>{t(LEAVE_NS, "col_status")}</th></tr></thead>
                          <tbody>
                            {pageRows.map((row) => {
                              const state = requestState(row.raw_status, row.ends_on);
                              return (
                                <tr key={row.id}>
                                  <td><Stacked main={<PersonCell name={row.employee_name} code={row.employee_code} />} sub={row.department ?? undefined} /></td>
                                  <td>{leaveName(row.leave_type, row.leave_type_name, t(LEAVE_NS, "leave_fallback"))}</td>
                                  <td className={ui.nowrap}><Stacked main={rangeLabel(row.starts_on, row.ends_on, locale)} sub={row.actual_return_date ? t(NS, "back_early_on", { date: rangeLabel(row.actual_return_date, row.actual_return_date, locale) }) : undefined} /></td>
                                  <td className={ui.numeric}>{t(LEAVE_NS, "days", { count: row.requested_days })}</td>
                                  <td><Badge tone={state.tone}>{t(LEAVE_NS, `state_${state.key}`)}</Badge></td>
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
    </div>
  );
}
