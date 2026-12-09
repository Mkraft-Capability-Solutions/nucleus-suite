"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { useMemo, useState } from "react";
import useSWR from "swr";
import { Settings2, ShieldCheck } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { FLAG_RULES, type FlagRule, type FlagRuleKey, type FlagSeverity } from "@/lib/employee-flags";
import { Badge, Button, EmptyState, ErrorState, Panel, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { apiMessage, formatDate, getJson } from "../data";
import { FilledField } from "@/components/Common/FilledField";
import styles from "./Flags.module.css";
import NotAvailable from "@/components/Common/NotAvailable";
import { RulesDialog } from "./RulesDialog";

const NS = "modules.CoreHr.Flags";
const SKELETON_ROWS = 6;
const SKELETON_COLUMNS = 5;

type FlagItem = {
  id: string; employeeId: string; rule: FlagRuleKey; severity: FlagSeverity; dueDate: string | null; daysLeft: number | null; detail: string;
  employee: { id: string; code: string; name: string; designation: string | null; department: string | null; location: string | null;
    departmentName: string | null; locationName: string | null; companyId: string | null; company: string | null };
};
type FilterOption = { value: string; label: string };
type FlagsPayload = {
  today: string;
  rules: FlagRule[];
  rulesUpdatedAt: string | null;
  flags: FlagItem[];
  summary: { alerts: number; warnings: number; employees: number; checked: number };
  options: { companies: Array<{ id: string; name: string; parentId: string | null }>; locations: FilterOption[]; departments: FilterOption[] };
};

/** Companies in group order (parents before their children), indented by depth. */
function companyOptions(companies: FlagsPayload["options"]["companies"]) {
  const result: Array<{ id: string; label: string }> = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const company of companies.filter((entry) => entry.parentId === parentId)) {
      result.push({ id: company.id, label: `${"  ".repeat(depth)}${depth ? "└ " : ""}${company.name}` });
      visit(company.id, depth + 1);
    }
  };
  visit(null, 0);
  // Companies whose parent is not listed (should not happen) still appear.
  for (const company of companies) if (!result.some((entry) => entry.id === company.id)) result.push({ id: company.id, label: company.name });
  return result;
}

/**
 * Warnings and alerts across the organisation and every company of the group. Read-only: the flags
 * come from the employee records, so they clear when the record is updated. Administrators set the
 * rules (when a warning or an alert starts) from here.
 */
export default function Flags({ canManageRules, onOpenEmployee }: { canManageRules: boolean; onOpenEmployee: (id: string) => void }) {
  const { t, locale } = useTranslation();
  const [filters, setFilters] = useState({ company: "", location: "", department: "", severity: "", rule: "" });
  const [rulesOpen, setRulesOpen] = useState(false);
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const flags = useSWR<{ data: FlagsPayload }>(`/api/v1/employee-flags${query ? `?${query}` : ""}`, getJson, { keepPreviousData: true, revalidateOnFocus: false });
  const data = flags.data?.data;
  const companies = useMemo(() => companyOptions(data?.options.companies ?? []), [data?.options.companies]);
  const set = (key: keyof typeof filters, value: string) => setFilters((current) => ({ ...current, [key]: value }));

  if (flags.error && !data) return <ErrorState message={apiMessage(t, flags.error)} onRetry={() => void flags.mutate()} />;

  const metrics = [
    { label: t(NS, "metric_alerts"), value: data?.summary.alerts, detail: t(NS, "metric_alerts_detail"), tone: "alert" },
    { label: t(NS, "metric_warnings"), value: data?.summary.warnings, detail: t(NS, "metric_warnings_detail"), tone: "warning" },
    { label: t(NS, "metric_employees"), value: data?.summary.employees, detail: data ? t(NS, "metric_checked", { count: data.summary.checked }) : "", tone: "" },
  ];

  return (
    <div className={cx(styles.stack, ui.fit)}>
      <div className={styles.metrics} role="list">
        {metrics.map((metric) => (
          <div key={metric.label} role="listitem" className={styles.metric}>
            <span className={styles.metricLabel}>{metric.tone && <span className={cx(styles.dot, metric.tone === "alert" ? styles.dotAlert : styles.dotWarning)} aria-hidden="true" />}{metric.label}</span>
            <span className={styles.metricValue}>{metric.value === undefined ? t("common.not_available", "Not available") : metric.value.toLocaleString(locale)}</span>
            <span className={styles.metricDetail}>{metric.detail}</span>
          </div>
        ))}
      </div>

      <div className={styles.toolbar}>
        <div className={ui.pills} role="group" aria-label={t(NS, "severity")}>
          {[["", t(NS, "severity_all")], ["alert", t(NS, "metric_alerts")], ["warning", t(NS, "metric_warnings")]].map(([value, label]) => (
            <button key={value} type="button" className={ui.pill} aria-pressed={filters.severity === value} onClick={() => set("severity", value)}>{label}</button>
          ))}
        </div>
        <div className={styles.filters}>
          <FilledField as="select" compact id="flags-company" label={t(NS, "company")} value={filters.company} onChange={(event) => set("company", event.target.value)}>
            <option value="">{t(NS, "all_companies")}</option>
            {companies.map((company) => <option key={company.id} value={company.id}>{company.label}</option>)}
          </FilledField>
          <FilledField as="select" compact id="flags-location" label={t(NS, "location")} value={filters.location} onChange={(event) => set("location", event.target.value)}>
            <option value="">{t(NS, "all_locations")}</option>
            {(data?.options.locations ?? []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </FilledField>
          <FilledField as="select" compact id="flags-department" label={t(NS, "department")} value={filters.department} onChange={(event) => set("department", event.target.value)}>
            <option value="">{t(NS, "all_departments")}</option>
            {(data?.options.departments ?? []).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </FilledField>
          <FilledField as="select" compact id="flags-rule" label={t(NS, "rule")} value={filters.rule} onChange={(event) => set("rule", event.target.value)}>
            <option value="">{t(NS, "every_rule")}</option>
            {FLAG_RULES.map((rule) => <option key={rule.key} value={rule.key}>{t(NS, `rule_${rule.key}_label`)}</option>)}
          </FilledField>
        </div>
      </div>

      <Panel
        fill
        title={t(NS, "title")}
        subtitle={data ? t(NS, "subtitle", { date: formatDate(data.today, locale) }) : t(NS, "loading")}
        actions={<Button size="sm" icon={Settings2} onClick={() => setRulesOpen(true)}>{canManageRules ? t(NS, "set_up_rules") : t(NS, "rules")}</Button>}
        flush
      >
        {!data ? <SkeletonRows rows={SKELETON_ROWS} columns={SKELETON_COLUMNS} /> : data.flags.length === 0 ? (
          <EmptyState icon={ShieldCheck} title={t(NS, "empty_title")}>
            {t(NS, query ? "empty_filtered" : "empty_body")}
          </EmptyState>
        ) : (
          <PagedRows rows={data.flags}>{(pageRows, pager) => (<><div className={ui.tableWrap}>
            <table className={cx(ui.table, styles.table)}>
              <thead>
                <tr><th scope="col">{t(NS, "severity")}</th><th scope="col">{t(NS, "col_employee")}</th><th scope="col">{t(NS, "col_what")}</th><th scope="col">{t(NS, "col_due")}</th><th scope="col">{t(NS, "company")}</th><th scope="col">{t(NS, "location")}</th><th scope="col">{t(NS, "department")}</th></tr>
              </thead>
              <tbody>
                {pageRows.map((flag) => (
                  <tr key={flag.id}>
                    <td><Badge tone={flag.severity === "alert" ? "danger" : "warning"} dot>{t(NS, flag.severity === "alert" ? "badge_alert" : "badge_warning")}</Badge></td>
                    <td>
                      <button type="button" className={styles.person} onClick={() => onOpenEmployee(flag.employee.id)}>
                        <span className={styles.strong}>{flag.employee.name}</span>
                        <span className={styles.sub}>{flag.employee.code}{flag.employee.designation ? ` · ${flag.employee.designation}` : ""}</span>
                      </button>
                    </td>
                    <td><span className={styles.strong}>{t(NS, `rule_${flag.rule}_label`)}</span><span className={styles.sub}>{flag.detail}</span></td>
                    <td className={styles.nowrap}>{flag.dueDate ? formatDate(flag.dueDate, locale) : t("common.not_available", "Not available")}</td>
                    <td>{flag.employee.company ?? <NotAvailable />}</td>
                    <td>{flag.employee.locationName ?? flag.employee.location ?? <NotAvailable />}</td>
                    <td>{flag.employee.departmentName ?? flag.employee.department ?? <NotAvailable />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>{pager}</>)}</PagedRows>
        )}
      </Panel>

      {rulesOpen && data && (
        <RulesDialog rules={data.rules} updatedAt={data.rulesUpdatedAt} canManage={canManageRules} onClose={() => setRulesOpen(false)} onSaved={() => { setRulesOpen(false); void flags.mutate(); }} />
      )}
    </div>
  );
}
