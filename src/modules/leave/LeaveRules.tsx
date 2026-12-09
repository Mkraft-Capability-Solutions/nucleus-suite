"use client";

import NotAvailable from "@/components/Common/NotAvailable";
import { ScrollText } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { PagedRows } from "@/components/Common/usePagedRows";
import { Details, EmptyState, ErrorState, Panel, SkeletonRows, ui } from "@/design/redesign/ui";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useLeaveEngine, useLeaveTypes, type LeaveEngine, type LeaveTypeRow } from "./data";
import { LEAVE_NS, leaveName, rangeLabel } from "./format";
import styles from "./Leave.module.css";

const NS = "modules.Leave.Rules";

/** Leave types, the rules each follows, and the entitlement by band. Read-only. */
export default function LeaveRules() {
  const { t, locale } = useTranslation();
  const engine = useLeaveEngine();
  const types = useLeaveTypes();
  if (engine.error) return <ErrorState message={userErrorMessage(engine.error)} onRetry={() => void engine.mutate()} />;
  if (!engine.data) return <Panel><SkeletonRows rows={6} columns={3} /></Panel>;
  const data = engine.data;
  const typeRows = types.data ?? [];
  const fallback = t(LEAVE_NS, "leave_fallback");
  const dash = <NotAvailable />;

  return (
    <div className={styles.section}>
      <div className={ui.grid2}>
        <Panel title={t(NS, "types_title")} subtitle={t(NS, "types_subtitle")} flush>
          {types.error ? <ErrorState message={userErrorMessage(types.error)} onRetry={() => void types.mutate()} />
            : !types.data ? <SkeletonRows rows={3} columns={3} />
              : typeRows.length === 0 ? <EmptyState icon={ScrollText} title={t(NS, "types_empty")} />
                : (
                  <PagedRows<LeaveTypeRow> rows={typeRows}>
                    {(pageRows, pager) => (
                      <>
                        <div className={ui.tableWrap}>
                          <table className={ui.table}>
                            <thead><tr><th>{t(NS, "col_type")}</th><th>{t(NS, "col_code")}</th><th className={styles.hideSm}>{t(NS, "col_unit")}</th></tr></thead>
                            <tbody>
                              {pageRows.map((row) => (
                                <tr key={row.id}><td>{leaveName(row.attributes.code, row.attributes.name, fallback)}</td><td className={ui.mono}>{row.attributes.code ?? dash}</td><td className={styles.hideSm}>{row.attributes.unit ?? dash}</td></tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {pager}
                      </>
                    )}
                  </PagedRows>
                )}
        </Panel>
        <Panel title={t(NS, "pack_title")} subtitle={t(NS, "pack_subtitle")}>
          {data.engine.rulePackCode || data.engine.rules.length ? (
            <>
              <Details items={[
                { label: t(NS, "pack_code"), value: data.engine.rulePackCode },
                { label: t(NS, "pack_version"), value: data.engine.rulePackVersion },
                { label: t(NS, "pack_from"), value: data.engine.effectiveFrom ? rangeLabel(data.engine.effectiveFrom, data.engine.effectiveFrom, locale) : null },
              ]} />
              {data.engine.rules.length > 0 && <ul className={styles.ruleList}>{data.engine.rules.map((rule) => <li key={rule}>{rule}</li>)}</ul>}
            </>
          ) : <EmptyState icon={ScrollText} title={t(NS, "pack_empty")} />}
        </Panel>
      </div>

      <Panel title={t(NS, "limits_title")} subtitle={t(NS, "limits_subtitle")} flush>
        {data.leaveTypeRules.length === 0 ? <EmptyState icon={ScrollText} title={t(NS, "limits_empty")}>{t(NS, "limits_empty_hint")}</EmptyState> : (
          <PagedRows<LeaveEngine["leaveTypeRules"][number]> rows={data.leaveTypeRules}>
            {(pageRows, pager) => (
              <>
                <div className={ui.tableWrap}>
                  <table className={ui.table}>
                    <thead><tr><th>{t(NS, "col_type")}</th><th>{t(NS, "col_carry")}</th><th className={styles.hideSm}>{t(NS, "col_expiry")}</th><th className={styles.hideSm}>{t(NS, "col_year_end")}</th><th className={ui.numeric}>{t(NS, "col_max_month")}</th><th className={styles.hideSm}>{t(NS, "col_not_with")}</th></tr></thead>
                    <tbody>
                      {pageRows.map((rule) => (
                        <tr key={rule.code}>
                          <td>{leaveName(rule.code, rule.name, fallback)}</td>
                          <td>{rule.carryForward ?? dash}</td>
                          <td className={styles.hideSm}>{rule.expiryRule ?? dash}</td>
                          <td className={styles.hideSm}>{rule.yearEndAction ?? dash}</td>
                          <td className={ui.numeric}>{rule.maxPerMonth ?? dash}</td>
                          <td className={styles.hideSm}>{rule.cannotCombineWith.length ? rule.cannotCombineWith.join(", ") : dash}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {pager}
              </>
            )}
          </PagedRows>
        )}
      </Panel>

      <Panel title={t(NS, "bands_title")} subtitle={t(NS, "bands_subtitle")} flush>
        {data.bandRules.length === 0 ? <EmptyState icon={ScrollText} title={t(NS, "bands_empty")} /> : (
          <PagedRows<LeaveEngine["bandRules"][number]> rows={data.bandRules}>
            {(pageRows, pager) => (
              <>
                <div className={ui.tableWrap}>
                  <table className={ui.table}>
                    <thead><tr><th>{t(NS, "col_band")}</th><th>{t(NS, "col_type")}</th><th className={ui.numeric}>{t(NS, "col_days_year")}</th><th>{t(NS, "col_credited")}</th><th className={styles.hideSm}>{t(NS, "col_policy")}</th></tr></thead>
                    <tbody>
                      {pageRows.map((rule, index) => (
                        <tr key={`${rule.policyCode}-${rule.leaveType}-${index}`}>
                          <td>{rule.leaveBand ?? t(NS, "band_all")}</td>
                          <td>{leaveName(rule.leaveType, null, fallback)}</td>
                          <td className={ui.numeric}>{rule.annualDays ?? dash}</td>
                          <td>{[rule.accrualFrequency, rule.creditDate].filter(Boolean).join(" · ") || dash}</td>
                          <td className={styles.hideSm}>{rule.policyCode}</td>
                        </tr>
                      ))}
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
