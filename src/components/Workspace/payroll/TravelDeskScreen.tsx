"use client";

import { useState, type ReactNode } from "react";
import { Briefcase, Inbox, Landmark, Plane, Plus } from "lucide-react";
import { NavPageTitle } from "@/lib/nav-page-title";
import { FilledField } from "@/components/Common/FilledField";
import { PagedRows } from "@/components/Common/usePagedRows";
import { TRAVEL_STATUSES } from "@/lib/travel-expense/workflow";
import type { DeskContextView, TravelView } from "@/lib/travel-expense/views";
import { formatDate, formatMoney, useResource } from "./payroll-client";
import { DataState, Notice, usePayrollT } from "./PayrollParts";
import { ChainCell, DeskActionDialog, DeskStatusBadge, DeskViewTabs, RowActions, type ActionTarget, type DeskViewKey, type Notify } from "./DeskParts";
import TravelRequestDialog from "./TravelRequestDialog";
import { deskListPath, DESK_ENDPOINTS } from "./travel-expense-client";
import { deskStatusLabel, requestTypeLabel, TE, transportLabel } from "./travel-expense-labels";
import styles from "../PayrollView.module.css";
import desk from "./TravelExpense.module.css";

/**
 * Travel on duty (menu `ops_travel`): raise a trip with its estimate and advance, follow it through the
 * manager → finance chain, and — for finance — disburse the advance and settle the trip against its claims
 * (the advance is recovered in payroll). Every list and action comes from `/api/v1/travel-expense/travel`.
 */

export default function TravelDeskScreen({ notify }: { notify: Notify }) {
  const { t } = usePayrollT();
  const context = useResource<DeskContextView>(DESK_ENDPOINTS.context);
  const ready = context.state.status === "ready" ? context.state.data : null;
  const views: Array<{ key: DeskViewKey; label: string; icon: ReactNode }> = [];
  if (ready?.capabilities.canFile) views.push({ key: "mine", label: t(`${TE}.text_view_my_trips`, "My travel requests"), icon: <Plane size={16} aria-hidden="true" /> });
  if (ready?.capabilities.canApproveTeam) views.push({ key: "approvals", label: t(`${TE}.text_view_approvals`, "Awaiting my approval"), icon: <Inbox size={16} aria-hidden="true" /> });
  if (ready?.capabilities.canApproveAll && ready.capabilities.canReadAll) views.push({ key: "finance", label: t(`${TE}.text_view_finance_trips`, "Finance: advances and settlement"), icon: <Landmark size={16} aria-hidden="true" /> });
  const [chosenView, setChosenView] = useState<DeskViewKey | null>(null);
  const view = views.find((candidate) => candidate.key === chosenView)?.key ?? views[0]?.key ?? null;
  const [status, setStatus] = useState("");
  const list = useResource<TravelView[]>(view ? deskListPath(DESK_ENDPOINTS.travel, view, status) : null);
  const [editing, setEditing] = useState<TravelView | "new" | null>(null);
  const [acting, setActing] = useState<{ action: string; target: ActionTarget } | null>(null);

  const onAction = (trip: TravelView, action: string) => {
    if (action === "edit") { setEditing(trip); return; }
    setActing({
      action,
      target: {
        kind: "travel", id: trip.id, version: trip.version, currency: trip.currency ?? "", title: trip.purpose,
        settlement: { advancePaidMinor: trip.advance?.paidMinor ?? 0, passedMinor: trip.claims.passedMinor },
      },
    });
  };

  return (
    <div className={styles.payrollContainer}>
      <div className={styles.headerRow}>
        <div className={styles.titleBlock}>
          <h2><NavPageTitle fallback={t(`${TE}.text_travel_title`, "Travel on duty")} /></h2>
          <p>{t(`${TE}.text_travel_subtitle`, "Trip requests with estimate and advance, approved by your manager and finance, then settled against the trip's claims.")}</p>
        </div>
        {ready?.capabilities.canFile && (
          <button type="button" className={styles.btnPrimary} onClick={() => setEditing("new")}><Plus size={15} aria-hidden="true" />{t(`${TE}.text_new_travel`, "New travel request")}</button>
        )}
      </div>

      <DataState resource={context.state} onRetry={context.reload}>
        {(data) => (
          <div className={styles.stack}>
            {!data.currency && <Notice tone="error">{t(`${TE}.text_err_currency`, "Your legal entity has no currency configured, so amounts cannot be entered.")}</Notice>}
            {views.length === 0 ? (
              <div className={styles.stateBox} role="note">{t(`${TE}.text_no_desk_access`, "Your role has no travel register. Ask your administrator if you need one.")}</div>
            ) : (
              <>
                <div className={desk.toolbar}>
                  <DeskViewTabs views={views} active={view ?? "mine"} onChange={setChosenView} label={t(`${TE}.text_travel_views`, "Travel registers")} />
                  <div className={desk.filters}>
                    <FilledField as="select" compact id="travel-status-filter" className={desk.filterField} label={t(`${TE}.text_status_filter`, "Status")} value={status} onChange={(event) => setStatus(event.target.value)}>
                      <option value="">{t(`${TE}.text_all_statuses`, "All statuses")}</option>
                      {TRAVEL_STATUSES.map((value) => <option key={value} value={value}>{deskStatusLabel(t, value)}</option>)}
                    </FilledField>
                  </div>
                </div>
                <section className={styles.tableContainer} aria-labelledby="travel-register">
                  <div className={styles.tableHeader}>
                    <strong id="travel-register" className={styles.strongText}><Briefcase size={16} aria-hidden="true" /> {views.find((candidate) => candidate.key === view)?.label}</strong>
                    {list.state.status === "ready" && list.state.meta.nextCursor ? <span className={styles.micro}>{t(`${TE}.text_latest_only`, "Showing the latest {count}; filter by status to narrow.", { count: list.state.data.length })}</span> : null}
                  </div>
                  <DataState resource={list.state} onRetry={list.reload} isEmpty={(rows) => rows.length === 0}
                    emptyText={view === "approvals" ? t(`${TE}.text_empty_approvals`, "Nothing is waiting for your decision.") : t(`${TE}.text_empty_trips`, "No travel requests here yet.")}>
                    {(rows) => <TravelTable rows={rows} showTraveller={view !== "mine"} onAction={onAction} busy={acting !== null} />}
                  </DataState>
                </section>
              </>
            )}
            {editing && <TravelRequestDialog context={data} existing={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={list.reload} notify={notify} />}
          </div>
        )}
      </DataState>
      {acting && <DeskActionDialog action={acting.action} target={acting.target} onClose={() => setActing(null)} onDone={list.reload} notify={notify} />}
    </div>
  );
}

function TravelTable({ rows, showTraveller, onAction, busy }: { rows: TravelView[]; showTraveller: boolean; onAction: (trip: TravelView, action: string) => void; busy: boolean }) {
  const { t, locale } = usePayrollT();
  const money = (minor: number, currency: string | null) => (currency ? formatMoney(minor, currency, locale) : t(`${TE}.text_currency_unknown`, "your entity currency"));
  const head = {
    request: t(`${TE}.text_col_request`, "Request"), route: t(`${TE}.text_col_route`, "Route and dates"), amounts: t(`${TE}.text_col_amounts`, "Estimate and advance"),
    claims: t(`${TE}.text_col_claims`, "Claims"), status: t(`${TE}.text_col_status`, "Status"), chain: t(`${TE}.text_col_chain`, "Approval chain"), actions: t(`${TE}.text_col_actions`, "Actions"),
  };
  return (
    <PagedRows rows={rows}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
      <table className={`${styles.dataTable} ${desk.cardTable}`}>
        <thead><tr>{Object.values(head).map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {pageRows.map((trip) => {
            const actions = trip.availableActions.includes("submit") ? ["edit", ...trip.availableActions] : trip.availableActions;
            return (
              <tr key={trip.id}>
                <td data-label={head.request}>
                  <div className={styles.strongText}>{trip.purpose}</div>
                  <div className={styles.micro}>{[requestTypeLabel(t, trip.requestType), showTraveller ? trip.employee?.name : null].filter(Boolean).join(" · ")}</div>
                </td>
                <td data-label={head.route}>
                  <div className={desk.route}>
                    <span>{t(`${TE}.text_route`, "{from} to {to}", { from: trip.origin, to: trip.destination })}</span>
                    <span className={styles.micro}>{t(`${TE}.text_dates`, "{start} – {end} · {mode}", { start: formatDate(trip.startDate, locale) ?? trip.startDate, end: formatDate(trip.endDate, locale) ?? trip.endDate, mode: transportLabel(t, trip.transport) })}</span>
                  </div>
                </td>
                <td data-label={head.amounts}>
                  <div className={styles.numeric}>{money(trip.estimatedCostMinor, trip.currency)}</div>
                  <div className={styles.micro}>
                    {trip.advance
                      ? t(`${TE}.text_advance_paid_on`, "Advance {amount} paid {date} (ref. {reference})", { amount: money(trip.advance.paidMinor, trip.currency), date: formatDate(trip.advance.paidAt, locale) ?? "", reference: trip.advance.paymentReference })
                      : trip.advanceMinor > 0 ? t(`${TE}.text_advance_asked`, "Advance asked {amount}", { amount: money(trip.advanceMinor, trip.currency) }) : t(`${TE}.text_no_advance`, "No advance")}
                  </div>
                </td>
                <td data-label={head.claims}>
                  <div className={styles.numeric}>{money(trip.claims.passedMinor, trip.currency)}</div>
                  <div className={styles.micro}>{t(`${TE}.text_claims_summary`, "{count, plural, =0 {No claims} one {# claim} other {# claims}}, {pending} pending", { count: trip.claims.count, pending: trip.claims.pendingCount })}</div>
                </td>
                <td data-label={head.status}>
                  <DeskStatusBadge status={trip.status} />
                  {trip.settlement && (
                    <div className={styles.micro}>
                      {trip.settlement.outcome === "payable" ? t(`${TE}.text_settled_payable`, "Net {amount} owed to the employee", { amount: money(trip.settlement.netMinor, trip.currency) })
                        : trip.settlement.outcome === "recoverable" ? t(`${TE}.text_settled_recoverable`, "Net {amount} recovered from the employee", { amount: money(-trip.settlement.netMinor, trip.currency) })
                          : t(`${TE}.text_settled_nil`, "Settled with nothing owed")}
                    </div>
                  )}
                </td>
                <td data-label={head.chain}><ChainCell approvals={trip.approvals} status={trip.status} /></td>
                <td data-label=""><RowActions actions={actions} onAction={(action) => onAction(trip, action)} disabled={busy} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>{pager}</>)}</PagedRows>
  );
}
