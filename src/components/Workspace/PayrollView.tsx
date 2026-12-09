"use client";

import { NavPageTitle } from "@/lib/nav-page-title";
import { useState } from "react";
import { Award, FileText, Lock, PieChart, RefreshCw, ShieldCheck, TrendingUp, UploadCloud } from "lucide-react";
import { useHRMS } from "@/context/HRMSContext";
import { useResource } from "./payroll/payroll-client";
import { usePermissionState } from "@/hooks/usePermissions";
import { PAYROLL_ENDPOINTS } from "./payroll/payroll-api";
import { NS, usePayrollT } from "./payroll/PayrollParts";
import PayrollOverviewTab from "./payroll/PayrollOverviewTab";
import PayrollPayslipsTab from "./payroll/PayrollPayslipsTab";
import PayrollRunsTab from "./payroll/PayrollRunsTab";
import PayrollLoansTab from "./payroll/PayrollLoansTab";
import PayrollFnfTab from "./payroll/PayrollFnfTab";
import PayrollScopingTab from "./payroll/PayrollScopingTab";
import SalaryJournalModal from "./payroll/SalaryJournalModal";
import type { ComplianceObligation, FnfSettlement, LegalEntity, LoanRegister, PayrollOverview, PayrollRun } from "./payroll/payroll-types";
import styles from "./PayrollView.module.css";
import { FilledField } from "@/components/Common/FilledField";
import OverflowTabs, { overflowTabLabelClass } from "@/components/Common/OverflowTabs";
import TravelDeskScreen from "./payroll/TravelDeskScreen";
import ExpenseClaimsScreen from "./payroll/ExpenseClaimsScreen";

/**
 * Payroll workspace: gross-to-net and EWA, off-cycle runs, company loans, same-day
 * F&F and location scoping. Every value is read from a tenant-scoped API (see the
 * tab components); writes go through idempotent endpoints and the UI changes only
 * after the server accepts them.
 */

type Tab = "overview" | "payslips" | "offcycle" | "loans" | "fnf" | "scoping";

const SUB_FEATURE_TAB: Record<string, Tab> = {
  full_and_final: "fnf", fnf: "fnf", payroll_fnf: "fnf",
  loans_advances: "loans", loans: "loans",
  salary_simulator: "offcycle", offcycle: "offcycle", payroll_ewa: "offcycle",
  gl_mapping: "scoping", scoping: "scoping", payroll_accounting: "scoping",
  payroll_runs: "overview", pre_payroll_audit: "overview", payslips: "payslips", overview: "overview", payroll_global: "overview",
};

type Props = {
  onNavigate?: (tab: string, module?: string, sub?: string) => void;
  onSelectConsole?: (consoleId: string) => void;
  activeSubFeature?: string | null;
};

type Toast = (title: string, message: string, tone: "success" | "error" | "info") => void;

/** Travel on duty and expense claims are their own desks; the payroll engine's data is not loaded for them. */
export default function PayrollView(props: Props) {
  const { showToast } = (useHRMS() ?? {}) as { showToast?: Toast };
  const notify: Toast = (title, message, tone) => showToast?.(title, message, tone);
  if (props.activeSubFeature === "ops_travel") return <TravelDeskScreen notify={notify} />;
  if (props.activeSubFeature === "payroll_claims") return <ExpenseClaimsScreen notify={notify} />;
  return <PayrollEngineView {...props} notify={notify} />;
}

function PayrollEngineView({ onNavigate, onSelectConsole, activeSubFeature, notify }: Props & { notify: Toast }) {
  const { t } = usePayrollT();
  const initialTab = (activeSubFeature ? SUB_FEATURE_TAB[activeSubFeature] : undefined) ?? "overview";
  const [activeTab, setActiveTab] = useState<Tab>(initialTab);
  const [seenSubFeature, setSeenSubFeature] = useState(activeSubFeature ?? null);
  const [entityId, setEntityId] = useState("");
  const [journalOpen, setJournalOpen] = useState(false);

  // A deep link (sub-feature) selects its tab; adjusted during render, not in an effect.
  if ((activeSubFeature ?? null) !== seenSubFeature) {
    setSeenSubFeature(activeSubFeature ?? null);
    const mapped = activeSubFeature ? SUB_FEATURE_TAB[activeSubFeature] : undefined;
    if (mapped) setActiveTab(mapped);
  }

  const overview = useResource<PayrollOverview>(PAYROLL_ENDPOINTS.overview);
  const obligations = useResource<ComplianceObligation[]>(PAYROLL_ENDPOINTS.obligations);
  const entities = useResource<{ items: LegalEntity[] }>(PAYROLL_ENDPOINTS.legalEntities);
  const canReadPayroll = usePermissionState("payroll.read");
  const runs = useResource<PayrollRun[]>(PAYROLL_ENDPOINTS.runs, canReadPayroll);
  const loans = useResource<LoanRegister>(PAYROLL_ENDPOINTS.loanRegister, canReadPayroll);
  const settlements = useResource<FnfSettlement[]>(PAYROLL_ENDPOINTS.fnf);

  const entityList = entities.state.status === "ready" ? entities.state.data.items : [];
  const selectedEntity = entityList.find((entity) => entity.id === entityId) ?? entityList[0] ?? null;
  const openControlRoom = onNavigate || onSelectConsole ? () => {
    onSelectConsole?.("S5");
    onNavigate?.("dashboard", "dashboard", "s5");
  } : null;

  const tabs: Array<{ key: Tab; label: string; icon: typeof PieChart; badge: string | null; badgeClass: string }> = [
    { key: "overview", label: t(`${NS}.text_tab_overview`, "Gross-to-net and EWA"), icon: PieChart, badge: null, badgeClass: "" },
    { key: "payslips", label: t(`${NS}.text_tab_payslips`, "Payslips"), icon: FileText, badge: null, badgeClass: "" },
    { key: "offcycle", label: t(`${NS}.text_tab_runs`, "Off-cycle payroll runs"), icon: RefreshCw, badge: runs.state.status === "ready" ? String(runs.state.data.length) : t("common.not_available", "Not available"), badgeClass: styles.badgeInfo },
    { key: "loans", label: t(`${NS}.text_tab_loans`, "Company loans and guarantor lock"), icon: Lock, badge: loans.state.status === "ready" ? t(`${NS}.text_badge_locked`, "{count} locked", { count: loans.state.data.locks.length }) : t("common.not_available", "Not available"), badgeClass: loans.state.status === "ready" && loans.state.data.locks.length > 0 ? styles.badgeDanger : styles.badgeSuccess },
    { key: "fnf", label: t(`${NS}.text_tab_fnf`, "Same-day F&F and no-dues"), icon: Award, badge: settlements.state.status === "ready" ? t(`${NS}.text_badge_exits`, "{count} exits", { count: settlements.state.data.length }) : t("common.not_available", "Not available"), badgeClass: styles.badgePurple },
    { key: "scoping", label: t(`${NS}.text_tab_scoping`, "Location scoping"), icon: ShieldCheck, badge: null, badgeClass: "" },
  ];

  return (
    <div className={styles.payrollContainer}>
      <div className={styles.headerRow}>
        <div className={styles.titleBlock}>
          <h2><NavPageTitle fallback={t(`${NS}.text_title`, "Enterprise payroll engine and adjacencies")} /></h2>
          <p>{t(`${NS}.text_subtitle`, "Gross-to-net, earned wage access, off-cycle runs, guarantor-backed loans, same-day F&F and location-scoped salary security.")}</p>
        </div>
        <div className={styles.row}>
          <FilledField as="select" compact id="payroll-entity" className={styles.entityField} label={t(`${NS}.text_legal_entity`, "Legal entity")} value={selectedEntity?.id ?? ""} onChange={(event) => setEntityId(event.target.value)} disabled={entityList.length === 0}
            title={entities.state.status === "error" ? entities.state.message : undefined}>
            {entityList.length === 0 && <option value="">{entities.state.status === "loading" ? t(`${NS}.text_loading`, "Loading…") : t(`${NS}.text_no_entities`, "No legal entity")}</option>}
            {entityList.map((entity) => <option key={entity.id} value={entity.id}>{`${entity.legal_name} (${entity.currency_code})`}</option>)}
          </FilledField>
          {openControlRoom && (
            <button type="button" className={styles.btnSecondary} onClick={openControlRoom} title={t(`${NS}.text_open_control_room`, "Open the payroll control room dashboard")}>
              <TrendingUp size={15} aria-hidden="true" />{t(`${NS}.text_control_room`, "Control room")}
            </button>
          )}
          <button type="button" className={styles.btnSecondary} onClick={() => window.dispatchEvent(new CustomEvent("nucleus:open_bulk_upload"))} title={t(`${NS}.title_upload_employee_salary_structures_pay_sl`, "Upload Employee Salary Structures & Pay Slips in Bulk")}>
            <UploadCloud size={15} aria-hidden="true" />{t(`${NS}.text_bulk_structure_upload`, "Bulk Structure Upload")}
          </button>
          <button type="button" className={styles.btnSecondary} onClick={() => setJournalOpen(true)}>
            <FileText size={16} aria-hidden="true" />{t(`${NS}.text_finance_journal`, "Finance salary journal (GL)")}
          </button>
        </div>
      </div>

      <OverflowTabs aria-label={t(`${NS}.text_tabs_label`, "Payroll sections")}>
        {tabs.map(({ key, label, icon: Icon, badge, badgeClass }) => (
          <button key={key} type="button" role="tab" aria-selected={activeTab === key} title={label} onClick={() => setActiveTab(key)}>
            <Icon size={16} aria-hidden="true" /><span className={overflowTabLabelClass}>{label}</span>
            {badge !== null && <span className={`${styles.badge} ${badgeClass}`}>{badge}</span>}
          </button>
        ))}
      </OverflowTabs>

      <div role="tabpanel">
        {activeTab === "overview" && (
          <div className={styles.stack}>
            <PayrollOverviewTab overview={overview.state} obligations={obligations.state} packLabel={selectedEntity?.legal_name ?? null} onReload={overview.reload} onOpenControlRoom={openControlRoom} notify={notify} />
          </div>
        )}
        {activeTab === "payslips" && <PayrollPayslipsTab notify={notify} />}
        {activeTab === "offcycle" && <PayrollRunsTab runs={runs} notify={notify} />}
        {activeTab === "loans" && <PayrollLoansTab register={loans} notify={notify} />}
        {activeTab === "fnf" && <PayrollFnfTab settlements={settlements} notify={notify} />}
        {activeTab === "scoping" && <PayrollScopingTab />}
      </div>

      {journalOpen && (
        <SalaryJournalModal runs={runs} entities={entityList} onClose={() => setJournalOpen(false)} notify={notify} />
      )}
    </div>
  );
}
