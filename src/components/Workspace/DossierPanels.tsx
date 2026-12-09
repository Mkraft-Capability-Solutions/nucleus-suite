"use client";

import type { ReactNode } from "react";
import { formatMoney, toMinorUnits } from "@/lib/currencies";
import styles from "./DossierViewer.module.css";

/**
 * Read-only panels of the employee dossier. Every value comes from the employee record the screen loaded (the
 * directory row and its `details` from GET /api/v1/people); a value the record does not hold shows "Not recorded",
 * never a sample figure.
 */

export type DossierEmployee = { [field: string]: unknown; details?: Record<string, unknown> | null };
export type DossierT = (key: string, fallback: string, params?: Record<string, string | number>) => string;

const NS = "components.Workspace.EmployeeDossierModal";

/** First non-empty candidate as text, or null. */
export function pick(...candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue;
    const text = String(candidate).trim();
    if (text) return text;
  }
  return null;
}

export type Item = { id: string; label: string; value: string | null; wide?: boolean };

function InfoGrid({ items, missing }: { items: Item[]; missing: string }) {
  return (
    <dl className={styles.grid}>
      {items.map((item) => (
        <div key={item.id} className={styles.item} data-wide={item.wide || undefined}>
          <dt className={styles.label}>{item.label}</dt>
          <dd className={styles.value} data-missing={item.value === null || undefined}>{item.value ?? missing}</dd>
        </div>
      ))}
    </dl>
  );
}

function Panel({ children }: { children: ReactNode }) {
  return <div className={styles.panel}>{children}</div>;
}

const masked = (t: DossierT, value: string | null) => (value ? `${t(`${NS}.text_text`, "•••• ••••")} ${value.slice(-4)}` : null);

export function overviewItems(employee: DossierEmployee, t: DossierT, locale?: string): Item[] {
  void locale;
  const d = employee.details ?? {};
  const pan = pick(employee.pan, d.pan);
  return [
        { id: "name", label: t(`${NS}.text_full_name`, "Full Name"), value: pick(employee.name) },
        { id: "code", label: t(`${NS}.text_employee_code`, "Employee Code"), value: pick(employee.employeeCode, d.employeeCode, employee.id) },
        { id: "band", label: t(`${NS}.text_worker_class_band`, "Worker Class / Band"), value: pick(employee.band, d.category) },
        { id: "gender", label: t(`${NS}.text_gender_blood_group`, "Gender / Blood Group"), value: pick([pick(employee.gender, d.gender), pick(employee.bloodGroup, d.bloodGroup)].filter(Boolean).join(" · ")) },
        { id: "dob", label: t(`${NS}.text_date_of_birth`, "Date of Birth"), value: pick(employee.dob, d.dateOfBirth) },
        { id: "nationality", label: t(`${NS}.text_nationality_marital_status`, "Nationality / Marital Status"), value: pick([pick(employee.nationality, d.nationality), pick(employee.maritalStatus, d.maritalStatus)].filter(Boolean).join(" · ")) },
        { id: "pan", label: t(`${NS}.text_pan_card`, "PAN Card"), value: pan ? (employee.panVerified === true ? `${pan} ${t(`${NS}.text_verified`, "(Verified)")}` : pan) : null },
        { id: "aadhaar", label: t(`${NS}.text_aadhaar_uid`, "Aadhaar UID"), value: masked(t, pick(employee.aadhaar, d.aadhaar)) },
        { id: "uan", label: t(`${NS}.text_universal_account_no_uan`, "Universal Account No (UAN)"), value: pick(employee.uan, d.uan) },
        { id: "esic", label: t(`${NS}.text_esic_ip_number`, "ESIC IP Number"), value: pick(employee.esic, d.esicNumber, d.esic) },
  ];
}

export function OverviewPanel({ employee, t, locale }: { employee: DossierEmployee; t: DossierT; locale?: string }) {
  return <Panel><InfoGrid missing={t(`${NS}.text_not_recorded`, "Not recorded")} items={overviewItems(employee, t, locale)} /></Panel>;
}

export function contactItems(employee: DossierEmployee, t: DossierT, locale?: string): Item[] {
  void locale;
  const d = employee.details ?? {};
  const emergencyName = pick(employee.emergencyContact, d.emergencyContactName);
  const emergencyPhone = pick(employee.emergencyPhone, d.emergencyContactPhone);
  return [
        { id: "work", label: t(`${NS}.text_work_email`, "Work Email"), value: pick(employee.workEmail, employee.email, d.workEmail, d.email) },
        { id: "personal", label: t(`${NS}.text_personal_email`, "Personal Email"), value: pick(employee.personalEmail, d.personalEmail) },
        { id: "mobile", label: t(`${NS}.text_mobile_number`, "Mobile Number"), value: pick(employee.phone, d.phone, d.mobile) },
        { id: "emergency", label: t(`${NS}.text_emergency_contact`, "Emergency Contact"), value: pick([emergencyName, emergencyPhone].filter(Boolean).join(" · ")) },
        { id: "present", wide: true, label: t(`${NS}.text_present_residential_address`, "Present Residential Address"), value: pick(employee.presentAddress, d.presentAddress, d.currentAddress) },
        { id: "permanent", wide: true, label: t(`${NS}.text_permanent_address`, "Permanent Address"), value: pick(employee.permanentAddress, d.permanentAddress) },
  ];
}

export function ContactPanel({ employee, t, locale }: { employee: DossierEmployee; t: DossierT; locale?: string }) {
  return <Panel><InfoGrid missing={t(`${NS}.text_not_recorded`, "Not recorded")} items={contactItems(employee, t, locale)} /></Panel>;
}

export function placementItems(employee: DossierEmployee, t: DossierT, locale?: string): Item[] {
  void locale;
  const d = employee.details ?? {};
  return [
        { id: "entity", label: t(`${NS}.text_legal_entity`, "Legal Entity"), value: pick(d.legalEntityName, d.companyName, d.company) },
        { id: "location", label: t(`${NS}.text_work_location_plant`, "Work Location / Plant"), value: pick(employee.location, d.locationName) },
        { id: "department", label: t(`${NS}.text_department`, "Department"), value: pick(employee.dept, employee.department, d.departmentName) },
        { id: "designation", label: t(`${NS}.text_designation_role`, "Designation / Role"), value: pick(employee.role, employee.designation, d.designationName) },
        { id: "manager", label: t(`${NS}.text_reporting_manager`, "Reporting Manager"), value: pick(employee.manager, d.managerName) },
        { id: "joining", label: t(`${NS}.text_date_of_joining`, "Date of Joining"), value: pick(employee.joiningDate, d.joiningDate) },
        { id: "category", label: t(`${NS}.text_employment_category`, "Employment Category"), value: pick(d.employmentType, d.employmentCategory) },
        { id: "shift", label: t(`${NS}.text_shift_assignment`, "Shift Assignment"), value: pick(d.shiftName, d.shift) },
        { id: "rest", wide: true, label: t(`${NS}.text_labour_law_rest_day_policy`, "Labour Law & Rest Day Policy"), value: pick(d.weeklyOffPolicy, d.weeklyOff) },
  ];
}

export function PlacementPanel({ employee, t, locale }: { employee: DossierEmployee; t: DossierT; locale?: string }) {
  return <Panel><InfoGrid missing={t(`${NS}.text_not_recorded`, "Not recorded")} items={placementItems(employee, t, locale)} /></Panel>;
}

export function bankItems(employee: DossierEmployee, t: DossierT, locale?: string): Item[] {
  void locale;
  const d = employee.details ?? {};
  const money = (amount: unknown, currency: unknown) => {
    const text = pick(amount);
    if (!text) return null;
    const code = (pick(currency, d.currency) ?? "").toUpperCase();
    if (!code) return text;
    const minor = toMinorUnits(text, code);
    return minor === null ? null : formatMoney(minor, code, locale || undefined);
  };
  return [
        { id: "basic", label: t(`${NS}.text_basic_salary`, "Basic Salary"), value: money(d.basicMonthly ?? d.basicSalary, d.currency) },
        { id: "loanLimit", label: t(`${NS}.text_company_loan_limit`, "Company Loan Limit"), value: money(d.loanLimit, d.currency) },
        { id: "loans", label: t(`${NS}.text_active_loans`, "Active Loans"), value: pick(d.activeLoans) },
        { id: "bank", label: t(`${NS}.text_bank_name`, "Bank Name"), value: pick(employee.bankName, d.bankName) },
        { id: "account", label: t(`${NS}.text_account_number`, "Account Number"), value: masked(t, pick(employee.accountNumber, d.bankAccountNumber, d.accountNumber)) },
        { id: "ifsc", label: t(`${NS}.text_ifsc_code`, "IFSC Code"), value: pick(employee.ifsc, d.ifsc, d.bankIfsc) },
        { id: "mode", label: t(`${NS}.text_disbursement_mode`, "Disbursement Mode"), value: pick(d.paymentMode, d.disbursementMode) },
        { id: "masking", label: t(`${NS}.text_salary_masking_status`, "Salary Masking Status"), value: pick(d.salaryMasking) },
  ];
}

export function BankPanel({ employee, t, locale }: { employee: DossierEmployee; t: DossierT; locale?: string }) {
  return <Panel><InfoGrid missing={t(`${NS}.text_not_recorded`, "Not recorded")} items={bankItems(employee, t, locale)} /></Panel>;
}
