"use client";

import { useState } from "react";
import { CalendarPlus, CalendarX2, Undo2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { PagedRows } from "@/components/Common/usePagedRows";
import { Badge, Button, EmptyState, ErrorState, Panel, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useBalanceSummary, useMyRequests, type MyRequest } from "./data";
import { LEAVE_NS, canReturnEarly, isPending, isoToday, leaveName, rangeLabel, requestState, roundDays } from "./format";
import { notAvailableText } from "@/lib/not-available";
import EarlyReturnDrawer from "./EarlyReturnDrawer";
import styles from "./Leave.module.css";

export { EarlyReturnDrawer };

const NS = "modules.Leave.MyLeave";
const TERMINAL = ["rejected", "cancelled"];

export default function MyLeave({ employeeId, onApply }: { employeeId: string; onApply: () => void }) {
  const { t, locale } = useTranslation();
  const balances = useBalanceSummary(employeeId);
  const requests = useMyRequests(employeeId);
  const [returning, setReturning] = useState<MyRequest | null>(null);
  const today = isoToday();
  const rows = requests.data ?? [];
  const upcoming = rows.filter((row) => (row.ends_on ?? "") >= today && !TERMINAL.includes(row.status.toLowerCase())).sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  const past = rows.filter((row) => !upcoming.includes(row));
  const days = (count: number | null) => (count === null ? notAvailableText(locale) : t(LEAVE_NS, "days", { count }));

  return (
    <div className={styles.section}>
      <Panel title={t(NS, "balances_title")} subtitle={t(NS, "balances_subtitle")}
        actions={<Button variant="primary" icon={CalendarPlus} onClick={onApply}>{t(NS, "apply")}</Button>}>
        {balances.error ? <ErrorState message={userErrorMessage(balances.error)} onRetry={() => void balances.mutate()} />
          : !balances.data ? <SkeletonRows rows={2} columns={4} />
            : balances.data.length === 0 ? <EmptyState icon={CalendarX2} title={t(NS, "no_balances")}>{t(NS, "no_balances_hint")}</EmptyState>
              : (
                <ul className={styles.balances}>
                  {balances.data.map((line) => {
                    const available = roundDays(line.available);
                    return (
                      <li key={line.leaveType} className={styles.balance}>
                        <span className={styles.balanceName}>{leaveName(line.leaveType, line.leaveTypeName, t(LEAVE_NS, "leave_fallback"))}</span>
                        <span className={cx(styles.balanceValue, available !== null && available < 0 && styles.negative)}>
                          {available === null ? notAvailableText(locale) : <>{available.toLocaleString(locale)}<span className={styles.balanceUnit}> {t(NS, "unit_days", { count: available })}</span></>}
                        </span>
                        <span className={styles.balanceMeta}>
                          {line.pending > 0 && <span>{t(NS, "pending_note", { days: days(roundDays(line.pending)) })}</span>}
                          <span>{t(NS, "taken_note", { days: days(roundDays(line.takenThisYear)) })}</span>
                          {line.expiresOn && <span>{t(NS, "expires_note", { date: rangeLabel(line.expiresOn, line.expiresOn, locale) })}</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
        {balances.data?.[0]?.asOf && <p className={styles.footNote}>{t(NS, "as_of", { date: rangeLabel(balances.data[0].asOf, balances.data[0].asOf, locale) })}</p>}
      </Panel>

      <Panel title={t(NS, "upcoming_title")} flush>
        <RequestTable rows={upcoming} loading={!requests.data && !requests.error} error={requests.error ? userErrorMessage(requests.error) : null}
          onRetry={() => void requests.mutate()} empty={t(NS, "no_upcoming")} onReturn={setReturning} today={today} />
      </Panel>
      {past.length > 0 && (
        <Panel title={t(NS, "history_title")} flush>
          <RequestTable rows={past} loading={false} error={null} onRetry={() => undefined} empty={t(NS, "no_history")} onReturn={setReturning} today={today} />
        </Panel>
      )}

      {returning && <EarlyReturnDrawer request={returning} onClose={() => setReturning(null)} onSaved={() => { setReturning(null); void requests.mutate(); void balances.mutate(); }} />}
    </div>
  );
}

function RequestTable({ rows, loading, error, onRetry, empty, onReturn, today }: {
  rows: MyRequest[]; loading: boolean; error: string | null; onRetry: () => void; empty: string; onReturn: (row: MyRequest) => void; today: string;
}) {
  const { t, locale } = useTranslation();
  if (error) return <div className={styles.pad}><ErrorState message={error} onRetry={onRetry} /></div>;
  if (loading) return <SkeletonRows rows={3} columns={5} />;
  if (rows.length === 0) return <EmptyState icon={CalendarX2} title={empty} />;
  return (
    <PagedRows<MyRequest> rows={rows}>
      {(pageRows, pager) => (
        <>
          <div className={ui.tableWrap}>
            <table className={ui.table}>
              <thead><tr><th>{t(LEAVE_NS, "col_leave")}</th><th>{t(LEAVE_NS, "col_dates")}</th><th className={ui.numeric}>{t(LEAVE_NS, "col_days")}</th><th className={styles.hideSm}>{t(LEAVE_NS, "col_reason")}</th><th>{t(LEAVE_NS, "col_status")}</th><th aria-label={t(LEAVE_NS, "col_action")} /></tr></thead>
              <tbody>
                {pageRows.map((row) => {
                  const state = requestState(row.status, row.ends_on);
                  return (
                    <tr key={row.id}>
                      <td>{leaveName(row.leave_type, null, t(LEAVE_NS, "leave_fallback"))}</td>
                      <td className={ui.nowrap}>{rangeLabel(row.starts_on, row.ends_on, locale)}</td>
                      <td className={ui.numeric}>{row.requested_days}</td>
                      <td className={cx(styles.hideSm, styles.reason)}>{row.reason ?? notAvailableText(locale)}</td>
                      <td><Badge tone={state.tone}>{t(LEAVE_NS, `state_${state.key}`)}</Badge>{isPending(row.status) && <span className={styles.sub}>{t(NS, "waiting")}</span>}</td>
                      <td className={styles.rowActions}>{canReturnEarly(row.status, row.starts_on, row.ends_on, today) && <Button size="sm" icon={Undo2} onClick={() => onReturn(row)}>{t(LEAVE_NS, "back_early")}</Button>}</td>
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
  );
}
