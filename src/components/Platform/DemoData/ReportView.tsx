"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { downloadText } from "./client";
import type { DemoT } from "./i18n";
import { LIMITS } from "./options";
import { currencyTotals, formatCount, formatDateTime, formatMinor, reportFileName, reportJson, sortCurrencies, tableTotals } from "./report";
import type { DemoDataReport } from "./types";
import styles from "./DemoData.module.css";

export function scopeLabel(report: Pick<DemoDataReport, "scope" | "tenant">, k: DemoT): string {
  const scope = report.scope;
  if (!scope) return report.tenant;
  if (scope.kind === "all") return k("scope_all");
  if (scope.kind === "legal_entity") return k("scope_entity_value", { tenant: scope.tenantSlug, entity: scope.legalEntityId });
  return scope.tenantSlug;
}

/** Dry-run preview or final run report. */
export default function ReportView({ report, k, locale, headingId }: { report: DemoDataReport; k: DemoT; locale: string; headingId: string }) {
  const totals = tableTotals(report.perTable);
  const currencies = sortCurrencies(report.byCurrency);
  const money = currencyTotals(currencies);
  const groupCurrency = report.groupCurrency;
  const n = (value: number) => formatCount(value, locale);
  return (
    <section className={styles.panel} aria-labelledby={headingId}>
      <div className={styles.header}>
        <div>
          <h3 id={headingId} className={styles.sectionTitle}>{report.dryRun ? k("report_title_preview") : k("report_title_run")}</h3>
          <p className={styles.muted}>{k("report_meta", { batch: report.batchId, mode: k(`mode_${report.mode}`), scope: scopeLabel(report, k), actor: report.actor || k("value_not_available"), at: report.finishedAt ? formatDateTime(report.finishedAt, locale) : k("value_not_available") })}</p>
        </div>
        <button type="button" className={styles.btnGhost} onClick={() => downloadText(reportFileName(report), reportJson(report))}>{k("action_download_report")}</button>
      </div>

      <div className={styles.kpis}>
        <div className={styles.kpi}><span className={styles.muted}>{k("kpi_created")}</span><span className={styles.kpiValue}>{n(totals.created)}</span></div>
        <div className={styles.kpi}><span className={styles.muted}>{k("kpi_deleted")}</span><span className={styles.kpiValue}>{n(totals.deleted)}</span></div>
        <div className={styles.kpi}><span className={styles.muted}>{k("kpi_skipped")}</span><span className={styles.kpiValue}>{n(totals.skipped)}</span></div>
        <div className={styles.kpi}><span className={styles.muted}>{k("kpi_tables")}</span><span className={styles.kpiValue}>{n(report.perTable.length)}</span></div>
      </div>

      {report.errors.length > 0 && (
        <div className={styles.alert} role="alert"><strong>{k("label_errors")}</strong><ul>{report.errors.map((item, i) => <li key={i}>{item}</li>)}</ul></div>
      )}
      {report.warnings.length > 0 && (
        <div className={styles.info} role="status"><strong>{k("label_warnings")}</strong><ul>{report.warnings.map((item, i) => <li key={i}>{item}</li>)}</ul></div>
      )}

      <h4 className={styles.sectionTitle}>{k("label_per_table")}</h4>
      {report.perTable.length === 0 ? <p className={styles.muted}>{k("empty_tables")}</p> : (
        <PagedRows rows={report.perTable}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
          <table className={styles.table}>
            <caption className={styles.msg}>{k("caption_per_table")}</caption>
            <thead><tr><th scope="col">{k("col_table")}</th><th scope="col" className={styles.num}>{k("col_created")}</th><th scope="col" className={styles.num}>{k("col_deleted")}</th><th scope="col" className={styles.num}>{k("col_skipped")}</th><th scope="col">{k("col_reason")}</th></tr></thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.table}><td className={styles.code}>{row.table}</td><td className={styles.num}>{n(row.created)}</td><td className={styles.num}>{n(row.deleted)}</td><td className={styles.num}>{n(row.skipped)}</td><td>{row.reason ?? ""}</td></tr>
              ))}
            </tbody>
          </table>
        </div>{pager}</>)}</PagedRows>
      )}

      {report.mode === "seed" && (
        <>
          <h4 className={styles.sectionTitle}>{k("label_sample")}</h4>
          {report.sample.length === 0 ? <p className={styles.muted}>{k("empty_sample")}</p> : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th scope="col">{k("col_name")}</th><th scope="col">{k("col_department")}</th><th scope="col">{k("col_entity")}</th><th scope="col">{k("col_currency")}</th><th scope="col">{k("col_expat")}</th></tr></thead>
                <tbody>
                  {report.sample.slice(0, LIMITS.sampleSize).map((person, i) => (
                    <tr key={`${person.name}-${i}`}><td>{person.name}</td><td>{person.department}</td><td>{person.entity}</td><td>{person.currency}</td><td>{person.expat ? k("option_yes") : k("option_no")}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h4 className={styles.sectionTitle}>{k("label_by_currency")}</h4>
          {currencies.length === 0 ? <p className={styles.muted}>{k("empty_currency")}</p> : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th scope="col">{k("col_currency")}</th><th scope="col" className={styles.num}>{k("col_headcount")}</th><th scope="col" className={styles.num}>{k("col_payroll_own")}</th><th scope="col" className={styles.num}>{groupCurrency ? k("col_payroll_group_code", { currency: groupCurrency }) : k("col_payroll_group")}</th></tr></thead>
                <tbody>
                  {currencies.map((row) => (
                    <tr key={row.currency}>
                      <td>{row.currency}</td>
                      <td className={styles.num}>{n(row.headcount)}</td>
                      <td className={styles.num}>{formatMinor(row.monthlyPayrollMinor, row.currency, locale)}</td>
                      <td className={styles.num}>{groupCurrency ? formatMinor(row.groupCurrencyMinor, groupCurrency, locale) : n(row.groupCurrencyMinor)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><th scope="row">{k("label_total")}</th><td className={styles.num}>{n(money.headcount)}</td><td /><td className={styles.num}>{groupCurrency ? formatMinor(money.groupCurrencyMinor, groupCurrency, locale) : n(money.groupCurrencyMinor)}</td></tr>
                </tfoot>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
