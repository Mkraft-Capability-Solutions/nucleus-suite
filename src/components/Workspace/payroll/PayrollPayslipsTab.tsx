"use client";

import { useState } from "react";
import { Download, Eye, FileSpreadsheet, Send } from "lucide-react";
import { usePermissionState } from "@/hooks/usePermissions";
import { DataState, NS, usePayrollT } from "./PayrollParts";
import { downloadText, formatMoney, formatPeriod, sendJson, useResource } from "./payroll-client";
import { payslipStateLabel } from "./payroll-labels";
import { usePayslipViewer } from "./payslip-print";
import PayslipDocumentView from "./PayslipDocumentView";
import type { PayslipSummary } from "./payroll-types";
import styles from "../PayrollView.module.css";
import { FilledField } from "@/components/Common/FilledField";

const PAGE_SIZE = 25;
const STATE_FILTERS = ["generated", "published", "viewed", "archived"] as const;

type Props = {
  notify: (title: string, message: string, tone: "success" | "error" | "info") => void;
};

/**
 * Payslips register. The server decides the scope: members with payroll read see the whole tenant (period, run and
 * state filters, publish, register export); everyone else sees only their own payslips. Same endpoint, same table.
 */
export default function PayrollPayslipsTab({ notify }: Props) {
  const { t, locale } = usePayrollT();
  const canRun = usePermissionState("payroll.run") === true;
  // null = not chosen yet: the register opens on the latest period that has payslips; "" = every period.
  const [period, setPeriod] = useState<string | null>(null);
  const [state, setState] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  // The list is ordered newest period first, so its first row names the latest period with payslips.
  const latest = useResource<PayslipSummary[]>(period === null ? "/api/v1/payslips?page=1&pageSize=1" : null);
  const latestResolved = period !== null || latest.state.status !== "loading";
  const latestPeriod = latest.state.status === "ready" ? (latest.state.data[0]?.period ?? "") : "";
  const effectivePeriod = period ?? latestPeriod;
  const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (effectivePeriod) query.set("period", effectivePeriod);
  if (state) query.set("state", state);
  const list = useResource<PayslipSummary[]>(`/api/v1/payslips?${query.toString()}`, latestResolved);
  const ready = list.state.status === "ready" ? list.state : null;
  const rows = ready ? ready.data : [];
  const total = ready && typeof ready.meta.total === "number" ? ready.meta.total : rows.length;
  const tenantWide = ready?.meta.scope === "all";
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const publishable = rows.filter((row) => row.state === "generated" && selected.has(row.id));

  const resetPage = () => { setPage(1); setSelected(new Set()); };
  const toggle = (id: string) => setSelected((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const title = t(`${NS}.text_payslip_title`, "Payslip");

  const viewer = usePayslipViewer();
  const show = async (id: string, download: boolean) => {
    const message = await viewer.open(id, { download });
    if (message) notify(title, message, "error");
  };
  const publish = async (items: PayslipSummary[]) => {
    setBusy(true);
    let failed = 0;
    for (const item of items) {
      const result = await sendJson(`/api/v1/payslips/${encodeURIComponent(item.id)}/transition`, { action: "publish" }, { key: crypto.randomUUID(), fallbackError: t(`${NS}.text_publish_failed`, "The payslip could not be published.") });
      if (!result.ok) failed += 1;
    }
    setBusy(false);
    setSelected(new Set());
    list.reload();
    if (failed > 0) notify(title, t(`${NS}.text_publish_partial`, "{count} payslips could not be published.", { count: failed }), "error");
    else notify(title, t(`${NS}.text_publish_done`, "{count} payslips published.", { count: items.length }), "success");
  };
  const exportRegister = () => {
    const header = [t(`${NS}.text_period`, "Period"), t(`${NS}.text_employee_code`, "Employee code"), t(`${NS}.text_employee_name`, "Employee name"), t(`${NS}.text_gross_pay`, "Gross pay"), t(`${NS}.text_total_deductions`, "Total deductions"), t(`${NS}.text_net_pay`, "Net pay"), t(`${NS}.text_status`, "Status")];
    const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const lines = rows.map((row) => [row.period, row.employeeCode, row.employeeName, formatMoney(row.grossMinor, row.currency, locale), formatMoney(row.deductionsMinor, row.currency, locale), formatMoney(row.netMinor, row.currency, locale), payslipStateLabel(t, row.state)].map(cell).join(","));
    downloadText("payslip-register.csv", [header.map(cell).join(","), ...lines].join("\n"), "text/csv;charset=utf-8");
  };

  return (
    <section className={styles.tableContainer} aria-labelledby="payroll-payslips-table">
      <div className={styles.tableHeader}>
        <strong id="payroll-payslips-table" className={styles.strongText}>
          {tenantWide ? t(`${NS}.text_payslip_register`, "Payslip register") : t(`${NS}.text_my_payslips`, "My payslips")}
        </strong>
        <div className={styles.row}>
          <FilledField compact id="payslip-period" type="month" label={t(`${NS}.text_period`, "Period")} value={effectivePeriod} onChange={(event) => { setPeriod(event.target.value); resetPage(); }} />
          <FilledField as="select" compact id="payslip-state" label={t(`${NS}.text_status`, "Status")} value={state} onChange={(event) => { setState(event.target.value); resetPage(); }}>
            <option value="">{t(`${NS}.text_all_statuses`, "All statuses")}</option>
            {STATE_FILTERS.map((key) => <option key={key} value={key}>{payslipStateLabel(t, key)}</option>)}
          </FilledField>
          {tenantWide && (
            <button type="button" className={styles.btnSecondary} onClick={exportRegister} disabled={rows.length === 0}>
              <FileSpreadsheet size={16} aria-hidden="true" />{t(`${NS}.text_export_register`, "Export register")}
            </button>
          )}
          {tenantWide && canRun && (
            <button type="button" className={styles.btnPrimary} onClick={() => void publish(publishable)} disabled={busy || publishable.length === 0}>
              <Send size={16} aria-hidden="true" />{t(`${NS}.text_publish_selected`, "Publish selected ({count})", { count: publishable.length })}
            </button>
          )}
        </div>
      </div>
      <DataState resource={list.state} onRetry={list.reload} isEmpty={(items) => items.length === 0} emptyText={t(`${NS}.text_no_payslips_found`, "No payslips match these filters.")}>
        {(items) => (
          <>
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    {tenantWide && canRun && <th scope="col"><span className={styles.srOnly}>{t(`${NS}.text_select`, "Select")}</span></th>}
                    <th scope="col">{t(`${NS}.text_period`, "Period")}</th>
                    {tenantWide && <th scope="col">{t(`${NS}.text_employee_name`, "Employee name")}</th>}
                    <th scope="col">{t(`${NS}.text_gross_pay`, "Gross pay")}</th>
                    <th scope="col">{t(`${NS}.text_total_deductions`, "Total deductions")}</th>
                    <th scope="col">{t(`${NS}.text_net_pay`, "Net pay")}</th>
                    <th scope="col">{t(`${NS}.text_status`, "Status")}</th>
                    <th scope="col"><span className={styles.srOnly}>{t(`${NS}.text_actions`, "Actions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const label = formatPeriod(item.period, locale) ?? item.period;
                    return (
                      <tr key={item.id}>
                        {tenantWide && canRun && (
                          <td><input type="checkbox" checked={selected.has(item.id)} onChange={() => toggle(item.id)} disabled={item.state !== "generated"} aria-label={t(`${NS}.text_select_payslip`, "Select payslip for {period}", { period: label })} /></td>
                        )}
                        <td>{label}</td>
                        {tenantWide && <td>{item.employeeName}<div className={styles.micro}>{item.employeeCode}</div></td>}
                        <td className={styles.numeric}>{formatMoney(item.grossMinor, item.currency, locale)}</td>
                        <td className={styles.numeric}>{formatMoney(item.deductionsMinor, item.currency, locale)}</td>
                        <td className={styles.numeric}>{formatMoney(item.netMinor, item.currency, locale)}</td>
                        <td>{payslipStateLabel(t, item.state)}</td>
                        <td>
                          <div className={styles.row}>
                            <button type="button" className={`${styles.btnSecondary} ${styles.btnSmall}`} onClick={() => void show(item.id, false)} aria-label={t(`${NS}.text_view_payslip_for`, "View payslip for {period}", { period: label })}>
                              <Eye size={14} aria-hidden="true" />{t(`${NS}.text_view`, "View")}
                            </button>
                            <button type="button" className={`${styles.btnPrimary} ${styles.btnSmall}`} onClick={() => void show(item.id, true)} aria-label={t(`${NS}.text_download_payslip_for`, "Download payslip for {period}", { period: label })}>
                              <Download size={14} aria-hidden="true" />{t(`${NS}.text_download`, "Download")}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className={styles.pager}>
              <button type="button" className={`${styles.btnSecondary} ${styles.btnSmall}`} onClick={() => { setPage(page - 1); setSelected(new Set()); }} disabled={page <= 1}>{t(`${NS}.text_previous`, "Previous")}</button>
              <span className={styles.micro}>{t(`${NS}.text_page_of`, "Page {page} of {pages}", { page, pages })}</span>
              <button type="button" className={`${styles.btnSecondary} ${styles.btnSmall}`} onClick={() => { setPage(page + 1); setSelected(new Set()); }} disabled={page >= pages}>{t(`${NS}.text_next`, "Next")}</button>
            </div>
          </>
        )}
      </DataState>
      {viewer.document && <PayslipDocumentView document={viewer.document} t={t} locale={locale} onClose={viewer.close} autoPrint={viewer.autoPrint} />}
    </section>
  );
}
