"use client";

import { Fragment, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Download, Inbox, Landmark, Plus, Receipt } from "lucide-react";
import { NavPageTitle } from "@/lib/nav-page-title";
import { FilledField } from "@/components/Common/FilledField";
import { PagedRows } from "@/components/Common/usePagedRows";
import { CLAIM_STATUSES } from "@/lib/travel-expense/workflow";
import type { ClaimView, DeskContextView } from "@/lib/travel-expense/views";
import { formatDate, formatMoney, formatPeriod, useResource } from "./payroll-client";
import { DataState, Notice, usePayrollT } from "./PayrollParts";
import { ChainCell, DeskActionDialog, DeskStatusBadge, DeskViewTabs, RowActions, type ActionTarget, type DeskViewKey, type Notify } from "./DeskParts";
import ExpenseClaimDialog from "./ExpenseClaimDialog";
import { deskListPath, DESK_ENDPOINTS, downloadClaimsCsv } from "./travel-expense-client";
import { claimCategoryLabel, deskStatusLabel, policyIssueLabel, TE } from "./travel-expense-labels";
import styles from "../PayrollView.module.css";
import desk from "./TravelExpense.module.css";

/**
 * Expense claims (menu `payroll_claims`): claims with line items and receipts, checked against the tenant's
 * category limits, approved by the manager then finance, and paid through a payroll period (a reimbursement
 * payroll input) or off-cycle. Finance gets the tenant-wide register with a CSV export.
 */

export default function ExpenseClaimsScreen({ notify }: { notify: Notify }) {
  const { t } = usePayrollT();
  const context = useResource<DeskContextView>(DESK_ENDPOINTS.context);
  const ready = context.state.status === "ready" ? context.state.data : null;
  const views: Array<{ key: DeskViewKey; label: string; icon: ReactNode }> = [];
  if (ready?.capabilities.canFile) views.push({ key: "mine", label: t(`${TE}.text_view_my_claims`, "My claims"), icon: <Receipt size={16} aria-hidden="true" /> });
  if (ready?.capabilities.canApproveTeam) views.push({ key: "approvals", label: t(`${TE}.text_view_approvals`, "Awaiting my approval"), icon: <Inbox size={16} aria-hidden="true" /> });
  if (ready?.capabilities.canApproveAll && ready.capabilities.canReadAll) views.push({ key: "finance", label: t(`${TE}.text_view_finance_claims`, "Finance register"), icon: <Landmark size={16} aria-hidden="true" /> });
  const [chosenView, setChosenView] = useState<DeskViewKey | null>(null);
  const view = views.find((candidate) => candidate.key === chosenView)?.key ?? views[0]?.key ?? null;
  const [status, setStatus] = useState("");
  const list = useResource<ClaimView[]>(view ? deskListPath(DESK_ENDPOINTS.claims, view, status) : null);
  const [editing, setEditing] = useState<ClaimView | "new" | null>(null);
  const [acting, setActing] = useState<{ action: string; target: ActionTarget } | null>(null);
  const [exporting, setExporting] = useState(false);

  const onAction = (claim: ClaimView, action: string) => {
    if (action === "edit") { setEditing(claim); return; }
    setActing({ action, target: { kind: "claim", id: claim.id, version: claim.version, currency: claim.currency ?? "", title: claim.title, totalMinor: claim.totalMinor } });
  };

  const exportCsv = async () => {
    setExporting(true);
    const done = await downloadClaimsCsv(status);
    setExporting(false);
    const title = t(`${TE}.text_export_csv`, "Export CSV");
    notify(title, done ? t(`${TE}.text_export_done`, "The claims register was downloaded.") : t(`${TE}.text_export_failed`, "The export could not be prepared. Try again."), done ? "success" : "error");
  };

  return (
    <div className={styles.payrollContainer}>
      <div className={styles.headerRow}>
        <div className={styles.titleBlock}>
          <h2><NavPageTitle fallback={t(`${TE}.text_claims_title`, "Expense claims")} /></h2>
          <p>{t(`${TE}.text_claims_subtitle`, "Itemised claims with receipts, checked against your expense policy, approved by your manager and finance, and paid through payroll.")}</p>
        </div>
        <div className={styles.row}>
          {view === "finance" && (
            <button type="button" className={styles.btnSecondary} onClick={() => void exportCsv()} disabled={exporting}><Download size={15} aria-hidden="true" />{exporting ? t(`${TE}.text_working`, "Working…") : t(`${TE}.text_export_csv`, "Export CSV")}</button>
          )}
          {ready?.capabilities.canFile && (
            <button type="button" className={styles.btnPrimary} onClick={() => setEditing("new")}><Plus size={15} aria-hidden="true" />{t(`${TE}.text_new_claim`, "New expense claim")}</button>
          )}
        </div>
      </div>

      <DataState resource={context.state} onRetry={context.reload}>
        {(data) => (
          <div className={styles.stack}>
            {!data.policy.configured && <Notice tone="info">{t(`${TE}.text_policy_unconfigured`, "No expense policy is configured for your organisation: no category limit applies and every line needs a receipt.")}</Notice>}
            {views.length === 0 ? (
              <div className={styles.stateBox} role="note">{t(`${TE}.text_no_claims_access`, "Your role has no expense-claim register. Ask your administrator if you need one.")}</div>
            ) : (
              <>
                <div className={desk.toolbar}>
                  <DeskViewTabs views={views} active={view ?? "mine"} onChange={setChosenView} label={t(`${TE}.text_claim_views`, "Claim registers")} />
                  <div className={desk.filters}>
                    <FilledField as="select" compact id="claim-status-filter" className={desk.filterField} label={t(`${TE}.text_status_filter`, "Status")} value={status} onChange={(event) => setStatus(event.target.value)}>
                      <option value="">{t(`${TE}.text_all_statuses`, "All statuses")}</option>
                      {CLAIM_STATUSES.map((value) => <option key={value} value={value}>{deskStatusLabel(t, value)}</option>)}
                    </FilledField>
                  </div>
                </div>
                <section className={styles.tableContainer} aria-labelledby="claims-register">
                  <div className={styles.tableHeader}>
                    <strong id="claims-register" className={styles.strongText}>{views.find((candidate) => candidate.key === view)?.label}</strong>
                    {list.state.status === "ready" && list.state.meta.nextCursor ? <span className={styles.micro}>{t(`${TE}.text_latest_only`, "Showing the latest {count}; filter by status to narrow.", { count: list.state.data.length })}</span> : null}
                  </div>
                  <DataState resource={list.state} onRetry={list.reload} isEmpty={(rows) => rows.length === 0}
                    emptyText={view === "approvals" ? t(`${TE}.text_empty_approvals`, "Nothing is waiting for your decision.") : t(`${TE}.text_empty_claims`, "No expense claims here yet.")}>
                    {(rows) => <ClaimsTable rows={rows} showClaimant={view !== "mine"} onAction={onAction} busy={acting !== null} />}
                  </DataState>
                </section>
              </>
            )}
            {editing && <ExpenseClaimDialog context={data} existing={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={list.reload} notify={notify} />}
          </div>
        )}
      </DataState>
      {acting && <DeskActionDialog action={acting.action} target={acting.target} onClose={() => setActing(null)} onDone={list.reload} notify={notify} />}
    </div>
  );
}

function ClaimsTable({ rows, showClaimant, onAction, busy }: { rows: ClaimView[]; showClaimant: boolean; onAction: (claim: ClaimView, action: string) => void; busy: boolean }) {
  const { t, locale } = usePayrollT();
  const [open, setOpen] = useState<string | null>(null);
  const money = (minor: number, currency: string | null) => (currency ? formatMoney(minor, currency, locale) : t(`${TE}.text_currency_unknown`, "your entity currency"));
  const head = {
    claim: t(`${TE}.text_col_claim`, "Claim"), amount: t(`${TE}.text_col_amount`, "Claimed and passed"), policy: t(`${TE}.text_col_policy`, "Policy"),
    payout: t(`${TE}.text_col_payout`, "Payout"), status: t(`${TE}.text_col_status`, "Status"), chain: t(`${TE}.text_col_chain`, "Approval chain"), actions: t(`${TE}.text_col_actions`, "Actions"),
  };
  return (
    <PagedRows rows={rows}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
      <table className={`${styles.dataTable} ${desk.cardTable}`}>
        <thead><tr>{Object.values(head).map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>
          {pageRows.map((claim) => {
            const actions = claim.availableActions.includes("submit") ? ["edit", ...claim.availableActions] : claim.availableActions;
            const overLimit = claim.lines.filter((line) => line.overLimit).length;
            const expanded = open === claim.id;
            return (
              <Fragment key={claim.id}>
                <tr>
                  <td data-label={head.claim}>
                    <button type="button" className={`${styles.btnSecondary} ${styles.btnSmall}`} aria-expanded={expanded} aria-controls={`claim-lines-${claim.id}`} onClick={() => setOpen(expanded ? null : claim.id)}>
                      {expanded ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                      {t(`${TE}.text_lines_count`, "{count, plural, one {# line} other {# lines}}", { count: claim.lines.length })}
                    </button>
                    <div className={styles.strongText}>{claim.title}</div>
                    <div className={styles.micro}>{[showClaimant ? claim.employee?.name : null, formatDate(claim.createdAt, locale)].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td data-label={head.amount}>
                    <div className={styles.numeric}>{money(claim.totalMinor, claim.currency)}</div>
                    <div className={styles.micro}>{claim.approvedAmountMinor !== null ? t(`${TE}.text_passed`, "Passed {amount}", { amount: money(claim.approvedAmountMinor, claim.currency) }) : t(`${TE}.text_not_passed`, "Not yet passed")}</div>
                  </td>
                  <td data-label={head.policy}>
                    {overLimit > 0
                      ? <span className={`${styles.badge} ${styles.badgeWarning}`}>{t(`${TE}.text_over_limit_count`, "{count, plural, one {# line over limit} other {# lines over limit}}", { count: overLimit })}</span>
                      : <span className={`${styles.badge} ${styles.badgeSuccess}`}>{t(`${TE}.text_within_policy`, "Within policy")}</span>}
                  </td>
                  <td data-label={head.payout}>
                    {claim.payment
                      ? <span className={styles.micro}>{t(`${TE}.text_paid_ref`, "Paid {date} (ref. {reference})", { date: formatDate(claim.payment.paidAt, locale) ?? "", reference: claim.payment.reference })}</span>
                      : claim.payroll
                        ? <span className={styles.micro}>{t(`${TE}.text_in_payroll`, "In {period} payroll", { period: formatPeriod(claim.payroll.period, locale) ?? claim.payroll.period })}</span>
                        : <span className={styles.micro}>{t(`${TE}.text_not_scheduled`, "Not scheduled")}</span>}
                  </td>
                  <td data-label={head.status}><DeskStatusBadge status={claim.status} /></td>
                  <td data-label={head.chain}><ChainCell approvals={claim.approvals} status={claim.status} /></td>
                  <td data-label=""><RowActions actions={actions} onAction={(action) => onAction(claim, action)} disabled={busy} /></td>
                </tr>
                {expanded && (
                  <tr id={`claim-lines-${claim.id}`} className={desk.detailRow}>
                    <td colSpan={7} data-label="">
                      <div className={desk.lines}>
                        {claim.lines.map((line, index) => (
                          <div key={`${claim.id}-${index}`} className={`${desk.lineCard} ${line.overLimit ? desk.lineFlag : ""}`}>
                            <div className={desk.lineHead}>
                              <span className={styles.strongText}>{t(`${TE}.text_line_summary`, "{category} · {date}", { category: claimCategoryLabel(t, line.category), date: formatDate(line.expenseDate, locale) ?? line.expenseDate })}</span>
                              <span className={styles.numeric}>{money(line.amountMinor, claim.currency)}</span>
                            </div>
                            <div className={desk.detailGrid}>
                              <div className={desk.detailItem}><span className={styles.micro}>{t(`${TE}.text_line_description`, "Description")}</span><span>{line.description}</span></div>
                              <div className={desk.detailItem}><span className={styles.micro}>{t(`${TE}.text_vendor`, "Vendor")}</span><span>{line.vendor ?? t("common.not_available", "Not available")}</span></div>
                              <div className={desk.detailItem}><span className={styles.micro}>{t(`${TE}.text_bill`, "Bill number")}</span><span>{line.billNumber ?? t("common.not_available", "Not available")}</span></div>
                              <div className={desk.detailItem}><span className={styles.micro}>{t(`${TE}.text_limit`, "Category limit")}</span><span>{line.limitMinor !== null ? money(line.limitMinor, claim.currency) : t(`${TE}.text_no_limit`, "No limit configured")}</span></div>
                              <div className={desk.detailItem}><span className={styles.micro}>{t(`${TE}.text_receipt`, "Receipt")}</span><span>{line.receiptDocumentId ? t(`${TE}.text_receipt_attached`, "Attached") : line.receiptRequired ? t(`${TE}.text_receipt_missing`, "Missing") : t(`${TE}.text_receipt_not_needed`, "Not needed")}</span></div>
                            </div>
                            {line.justification && <p className={styles.muted}>{t(`${TE}.text_justification_given`, "Justification: {text}", { text: line.justification })}</p>}
                            {line.issues.length > 0 && <ul className={desk.issueList}>{line.issues.map((issue) => <li key={issue}>{policyIssueLabel(t, issue)}</li>)}</ul>}
                          </div>
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>{pager}</>)}</PagedRows>
  );
}
