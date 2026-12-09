"use client";

import { useState } from "react";
import { Download, ExternalLink, FileText, RefreshCw } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { NavPageTitle } from "@/lib/nav-page-title";
import { downloadCSV } from "@/utils/exportUtils";
import styles from "../../ComplianceView.module.css";
import { useResource, useT } from "../api";
import ChallanDialog from "./ChallanDialog";
import local from "./StatutoryDues.module.css";
import { dateLabel, headLabel, money, periodLabel, statusLabel } from "./format";
import { SD_NS, type DueRow, type DueStatus, type StatutoryDuesView } from "./types";

type Notify = (title: string, message: string, tone: "success" | "error") => void;

const STATUS_CLASS: Record<DueStatus, string> = { pending: styles.badgeAmber, filed: styles.badgeGreen, late: local.badgeLate };

/** Existing screens this overview links to rather than duplicating (navigation catalog ids). */
const LINKS = [
  { id: "tax_declarations", key: "link_declarations", fallback: "Tax declarations" },
  { id: "statutory_register", key: "link_register", fallback: "Statutory filing register" },
  { id: "core_compliance", key: "link_compliance", fallback: "Compliance status" },
] as const;

function openScreen(id: string) {
  window.dispatchEvent(new CustomEvent("nucleus:navigate_tab", { detail: id }));
}

/**
 * Tax & statutory (payroll_tax): per-period TDS, PF, ESI, PT and LWF liability by legal entity and state, summed from
 * the payroll run lines, with the obligation-calendar due date, challan capture and the pending / filed / late status.
 * Reads GET /api/v1/statutory-dues; challans are written with POST /api/v1/statutory-dues.
 */
export default function StatutoryDuesScreen({ notify }: { notify: Notify }) {
  const { t, locale } = useT();
  const [period, setPeriod] = useState<string | null>(null);
  const [editing, setEditing] = useState<DueRow | null>(null);
  const url = `/api/v1/statutory-dues${period ? `?period=${encodeURIComponent(period)}` : ""}`;
  const resource = useResource<StatutoryDuesView>(url, t(`${SD_NS}.load_failed`, "Statutory dues could not be loaded."));
  const state = resource.state.status === "idle" ? { status: "loading" as const } : resource.state;
  const view = state.status === "ready" ? state.data : null;

  const exportCsv = () => {
    if (!view || !view.period || view.rows.length === 0) return;
    const headers = [t(`${SD_NS}.col_head`, "Head"), t(`${SD_NS}.col_entity`, "Legal entity"), t(`${SD_NS}.col_state`, "State"), t(`${SD_NS}.col_employees`, "Employees"),
      t(`${SD_NS}.col_employee_share`, "Employee share"), t(`${SD_NS}.col_employer_share`, "Employer share"), t(`${SD_NS}.col_total`, "Total due"), t(`${SD_NS}.col_due`, "Due date"),
      t(`${SD_NS}.col_status`, "Status"), t(`${SD_NS}.col_challan`, "Challan"), t(`${SD_NS}.paid_on`, "Paid on"), t(`${SD_NS}.amount_paid_plain`, "Amount paid")];
    const rows = view.rows.map((row) => [headLabel(t, row.head), row.legalEntityName ?? "", row.stateCode ?? "", String(row.employees),
      money(row.employeeMinor, row.currency, view.minorUnits, locale, t), money(row.employerMinor, row.currency, view.minorUnits, locale, t), money(row.totalMinor, row.currency, view.minorUnits, locale, t),
      row.dueDate ?? "", statusLabel(t, row.status), row.challan?.challanReference ?? "", row.challan?.paidOn ?? "", row.challan ? money(row.challan.amountPaidMinor, row.challan.currency, view.minorUnits, locale, t) : ""]);
    const result = downloadCSV(`statutory-dues-${view.period}.csv`, headers, rows) as { success?: boolean };
    if (result.success) notify(t(`${SD_NS}.export_done`, "Export complete"), t(`${SD_NS}.export_done_body`, "Statutory dues for {period} downloaded.", { period: periodLabel(view.period, locale) }), "success");
  };

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div>
          <h2><NavPageTitle fallback={t(`${SD_NS}.title`, "Tax and statutory dues")} /></h2>
          <p>{t(`${SD_NS}.subtitle`, "TDS, provident fund, ESI, professional tax and labour welfare fund owed for each payroll period, by legal entity and state, with due dates, challans and filing status.")}</p>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.btnSecondary} onClick={() => void resource.reload()}><RefreshCw size={16} aria-hidden="true" />{t(`${SD_NS}.refresh`, "Refresh")}</button>
          <button type="button" className={styles.btnSecondary} onClick={exportCsv} disabled={!view || view.rows.length === 0}><Download size={16} aria-hidden="true" />{t(`${SD_NS}.export`, "Export CSV")}</button>
        </div>
      </div>

      <nav className={local.links} aria-label={t(`${SD_NS}.links_title`, "Related screens")}>
        {LINKS.map((link) => (
          <button key={link.id} type="button" className={styles.btnSecondary} onClick={() => openScreen(link.id)}>
            <ExternalLink size={14} aria-hidden="true" />{t(`${SD_NS}.${link.key}`, link.fallback)}
          </button>
        ))}
      </nav>

      {state.status === "loading" && <p className={styles.stateNote} role="status">{t("common.loading", "Loading…")}</p>}
      {state.status === "error" && (
        <div className={styles.errorNote} role="alert">
          <span>{state.message}</span>
          <button type="button" className={styles.btnSecondary} onClick={() => void resource.reload()}>{t("common.retry", "Retry")}</button>
        </div>
      )}
      {view && <DuesBody view={view} locale={locale} onPeriod={setPeriod} onEdit={setEditing} />}

      {editing && view?.period && (
        <ChallanDialog due={editing} period={view.period} today={view.asOf} minorUnits={view.minorUnits} onClose={() => setEditing(null)}
          onSaved={(message) => { setEditing(null); notify(t(`${SD_NS}.saved_title`, "Challan recorded"), message, "success"); void resource.reload(); }} />
      )}
    </div>
  );
}

function DuesBody({ view, locale, onPeriod, onEdit }: { view: StatutoryDuesView; locale: string; onPeriod: (period: string) => void; onEdit: (row: DueRow) => void }) {
  const { t } = useT();
  if (!view.period) {
    return (
      <div className={styles.cardPanel}>
        <p className={local.empty}>{t(`${SD_NS}.empty_title`, "No payroll run has been calculated yet. Dues appear once a payroll run for a period is calculated.")}</p>
      </div>
    );
  }
  const list = new Intl.ListFormat(locale || undefined, { style: "long", type: "conjunction" });
  return (
    <>
      <div className={local.toolbar}>
        <FilledField as="select" id="dues-period" compact className={local.periodField} label={t(`${SD_NS}.period`, "Payroll period")} value={view.period} onChange={(event) => onPeriod(event.target.value)}>
          {view.periods.map((period) => <option key={period} value={period}>{periodLabel(period, locale)}</option>)}
        </FilledField>
        <p className={local.note}>{t(`${SD_NS}.rule_note`, "Amounts are summed from the payroll run lines, which were calculated against the run's statutory rule pack. No rate or slab is applied on this screen.")}</p>
      </div>

      {view.totals.length > 0 && (
        <div className={local.headGrid}>
          {view.totals.map((total) => (
            <div key={`${total.head}:${total.currency}`} className={local.headCard}>
              <span className={local.headName}>{headLabel(t, total.head)}</span>
              <span className={local.headValue}>{money(total.totalMinor, total.currency, view.minorUnits, locale, t)}</span>
              <span className={local.headSub}>{t(`${SD_NS}.outstanding`, "Outstanding {amount}", { amount: money(total.outstandingMinor, total.currency, view.minorUnits, locale, t) })}</span>
              {total.late > 0 && <span className={local.headSub}>{t(`${SD_NS}.late_count`, "{count, plural, one {# late} other {# late}}", { count: total.late })}</span>}
            </div>
          ))}
        </div>
      )}

      {view.notDeducted.length > 0 && (
        <p className={local.note}>{t(`${SD_NS}.not_deducted`, "Not deducted by any payroll run in this period: {heads}.", { heads: list.format(view.notDeducted.map((head) => headLabel(t, head))) })}</p>
      )}
      {!view.employerComputed && view.rows.length > 0 && (
        <p className={local.note}>{t(`${SD_NS}.employer_note`, "The payroll runs carry no employer contribution lines, so the employer share is shown as not computed rather than as zero.")}</p>
      )}

      <div className={styles.tableCard}>
        <div className={styles.tableHeader}>
          <h3><FileText size={16} aria-hidden="true" /> {t(`${SD_NS}.table_title`, "Dues for {period}", { period: periodLabel(view.period, locale) })}</h3>
        </div>
        {view.rows.length === 0 ? (
          <p className={local.empty}>{t(`${SD_NS}.period_empty`, "This period has no statutory deduction lines.")}</p>
        ) : (
          <div className={local.tableWrap}>
            <table className={styles.dataTable}>
              <thead>
                <tr>
                  <th scope="col">{t(`${SD_NS}.col_head`, "Head")}</th>
                  <th scope="col">{t(`${SD_NS}.col_entity`, "Legal entity")}</th>
                  <th scope="col">{t(`${SD_NS}.col_state`, "State")}</th>
                  <th scope="col" className={local.amount}>{t(`${SD_NS}.col_employee_share`, "Employee share")}</th>
                  <th scope="col" className={local.amount}>{t(`${SD_NS}.col_employer_share`, "Employer share")}</th>
                  <th scope="col" className={local.amount}>{t(`${SD_NS}.col_total`, "Total due")}</th>
                  <th scope="col">{t(`${SD_NS}.col_due`, "Due date")}</th>
                  <th scope="col">{t(`${SD_NS}.col_status`, "Status")}</th>
                  <th scope="col">{t(`${SD_NS}.col_challan`, "Challan")}</th>
                  {view.canRecord && <th scope="col"><span className={local.cellSub}>{t("common.actions", "Actions")}</span></th>}
                </tr>
              </thead>
              <tbody>
                {view.rows.map((row) => (
                  <tr key={row.key}>
                    <td>
                      {headLabel(t, row.head)}
                      {row.provisional && <span className={local.cellSub}>{t(`${SD_NS}.provisional`, "Provisional: the payroll run is not finalized")}</span>}
                    </td>
                    <td>
                      {row.legalEntityName ?? t("common.not_available", "Not available")}
                      <span className={local.cellSub}>{t(`${SD_NS}.employees`, "{count, plural, one {# employee} other {# employees}}", { count: row.employees })}</span>
                    </td>
                    <td>{row.level === "central" ? t(`${SD_NS}.central`, "All states") : row.stateCode ?? t("common.not_available", "Not available")}</td>
                    <td className={local.amount}>{money(row.employeeMinor, row.currency, view.minorUnits, locale, t)}</td>
                    <td className={local.amount}>{row.employerMinor === null ? <span className={local.cellSub}>{t(`${SD_NS}.employer_not_computed`, "Not computed")}</span> : money(row.employerMinor, row.currency, view.minorUnits, locale, t)}</td>
                    <td className={local.amount}>{money(row.totalMinor, row.currency, view.minorUnits, locale, t)}</td>
                    <td>
                      {dateLabel(row.dueDate, locale) ?? <span className={local.cellSub}>{t(`${SD_NS}.unscheduled`, "Not in the obligation calendar")}</span>}
                      {row.calendarTitle && <span className={local.cellSub}>{row.calendarTitle}</span>}
                    </td>
                    <td>
                      <span className={`${styles.statusBadge} ${STATUS_CLASS[row.status]}`}>{statusLabel(t, row.status)}</span>
                      {row.overdueDays !== null && <span className={local.cellSub}>{t(`${SD_NS}.overdue_days`, "{days, plural, one {# day overdue} other {# days overdue}}", { days: row.overdueDays })}</span>}
                      {row.paidLateDays !== null && <span className={local.cellSub}>{t(`${SD_NS}.paid_late`, "{days, plural, one {Paid # day late} other {Paid # days late}}", { days: row.paidLateDays })}</span>}
                    </td>
                    <td>
                      {row.challan ? (
                        <>
                          <span className={styles.mono}>{row.challan.challanReference}</span>
                          <span className={local.cellSub}>{dateLabel(row.challan.paidOn, locale)} · {money(row.challan.amountPaidMinor, row.challan.currency, view.minorUnits, locale, t)}</span>
                          {row.varianceMinor !== null && row.varianceMinor !== "0" && (
                            <span className={local.cellSub}>{t(`${SD_NS}.variance`, "Variance {amount}", { amount: money(row.varianceMinor, row.currency, view.minorUnits, locale, t) })}</span>
                          )}
                        </>
                      ) : <span className={local.cellSub}>{t(`${SD_NS}.no_challan`, "No challan recorded")}</span>}
                    </td>
                    {view.canRecord && (
                      <td>
                        <button type="button" className={styles.btnTableAction} onClick={() => onEdit(row)} disabled={!row.legalEntityId}>
                          {row.challan ? t(`${SD_NS}.edit_challan`, "Correct challan") : t(`${SD_NS}.record_challan`, "Record challan")}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className={local.note}>{t(`${SD_NS}.disclaimer`, "A challan records a payment already made at the bank or on the authority's portal. Nothing is transmitted from here.")}</p>
    </>
  );
}
