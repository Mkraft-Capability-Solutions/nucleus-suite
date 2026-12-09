"use client";

import { CalendarOff, CalendarRange } from "lucide-react";
import { EmptyState, InlineError, SkeletonStack, StatTiles } from "@/components/ui/dialog-kit";
import { LeaveStatusBadge } from "@/components/Leave/LeaveBits";
import { formatDays, formatLeaveDate, useLeaveResource, type BalanceCard, type LeaveRequestRow } from "@/components/Leave/leave-client";
import { pick, type DossierEmployee, type DossierT } from "./DossierPanels";
import styles from "./DossierViewer.module.css";

const NS = "components.Workspace.EmployeeDossierModal";
const REQUEST_PAGE = 20;

/** Leave balances (GET /api/v1/leave/balance-cards) and recent requests (GET /api/v1/leave-requests) of the employee. */
export function DossierLeaves({ employee, employeeId, t, locale }: { employee: DossierEmployee; employeeId: string | null; t: DossierT; locale: string }) {
  const failed = t(`${NS}.text_leave_failed`, "Leave records could not be loaded.");
  const cards = useLeaveResource<BalanceCard[]>(employeeId ? `/api/v1/leave/balance-cards?employeeId=${encodeURIComponent(employeeId)}` : null, failed);
  const requests = useLeaveResource<LeaveRequestRow[]>(employeeId ? `/api/v1/leave-requests?employeeId=${encodeURIComponent(employeeId)}&pageSize=${REQUEST_PAGE}` : null, failed);
  const missing = t(`${NS}.text_not_recorded`, "Not recorded");
  const d = employee.details ?? {};
  const gatePass = pick(d.gatePassAllowance);

  if (!employeeId) return <EmptyState icon={CalendarOff} title={t(`${NS}.text_leave_no_record`, "This person has no saved employee record, so there are no leave records.")} />;

  return (
    <div className={styles.panel}>
      {cards.state.status === "loading" && <SkeletonStack shapes={["card", "card"]} label={t(`${NS}.text_loading`, "Loading…")} />}
      {cards.state.status === "error" && <InlineError message={cards.state.message} />}
      {cards.state.status === "ready" && (cards.state.data.length === 0
        ? <EmptyState icon={CalendarRange} title={t(`${NS}.text_leave_no_balance`, "No leave has been credited to this employee yet.")} />
        : <StatTiles items={cards.state.data.map((card) => ({
          id: card.leaveType, icon: CalendarRange, label: card.leaveTypeName ?? card.leaveType, value: formatDays(card.available, locale),
          note: t(`${NS}.text_leave_allocated_availed`, "Allocated {allocated} · availed {availed}", { allocated: formatDays(card.allocated, locale), availed: formatDays(card.availed, locale) }),
        }))} />)}
      <dl className={styles.grid}>
        <div className={styles.item} data-wide="true">
          <dt className={styles.label}>{t(`${NS}.text_gate_pass_allowance`, "Gate Pass Allowance")}</dt>
          <dd className={styles.value} data-missing={gatePass === null || undefined}>{gatePass ?? missing}</dd>
        </div>
      </dl>
      {requests.state.status === "loading" && <SkeletonStack shapes={["line", "line", "line"]} label={t(`${NS}.text_loading`, "Loading…")} />}
      {requests.state.status === "error" && <InlineError message={requests.state.message} />}
      {requests.state.status === "ready" && (requests.state.data.length === 0
        ? <EmptyState icon={CalendarOff} title={t(`${NS}.text_leave_no_requests`, "No leave requests yet.")} />
        : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t(`${NS}.text_leave_period`, "Leave Period")}</th>
                  <th scope="col">{t(`${NS}.text_type`, "Type")}</th>
                  <th scope="col">{t(`${NS}.text_applied_days`, "Applied Days")}</th>
                  <th scope="col">{t(`${NS}.text_actual_utilized`, "Actual Utilized")}</th>
                  <th scope="col">{t(`${NS}.text_auto_re-credited`, "Auto Re-credited")}</th>
                  <th scope="col">{t(`${NS}.text_approval_chain`, "Approval Chain")}</th>
                </tr>
              </thead>
              <tbody>
                {requests.state.data.map((row) => (
                  <tr key={row.id}>
                    <td>{t(`${NS}.text_leave_range`, "{from} to {to}", { from: formatLeaveDate(row.starts_on, locale), to: formatLeaveDate(row.ends_on, locale) })}</td>
                    <td>{row.leave_type_name ?? row.leave_type}</td>
                    <td>{formatDays(Number(row.requested_days || 0), locale)}</td>
                    <td>{missing}</td>
                    <td>{missing}</td>
                    <td><LeaveStatusBadge rawStatus={row.raw_status} actualReturnDate={row.actual_return_date} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </div>
  );
}
