"use client";

import { useEffect, useState } from "react";
import { picklistLabel, type PicklistCode } from "@/lib/picklists";
import type { EmployeeIdentity, EmployeeRecord } from "@/modules/core-hr/data";
import type { DossierEmployee, DossierT } from "./DossierPanels";

const NS = "components.Workspace.EmployeeDossierModal";

type Loaded = { record: EmployeeRecord | null; failed: boolean };

/** Country name for an ISO 3166 alpha-2 code in the viewer's locale; any other value is returned as stored. */
export function countryName(value: string | null | undefined, locale?: string): string | null {
  if (!value) return null;
  if (!/^[A-Za-z]{2}$/.test(value)) return value;
  try {
    return new Intl.DisplayNames([locale || "en"], { type: "region" }).of(value.toUpperCase()) ?? value;
  } catch {
    return value;
  }
}

/** A stored picklist value ("b_positive", "divorced") as its label ("B+", "Divorced"). */
function labelOf(code: PicklistCode, value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return picklistLabel(code, value.trim().toLowerCase());
}

/** The dossier's flat `details` shape (the keys DossierPanels reads) built from the full employee record. */
export function dossierDetails(record: EmployeeRecord, t: DossierT, locale?: string): Record<string, unknown> {
  const id: Partial<EmployeeIdentity> = record.identity ?? {};
  const last4 = (value: string | null | undefined) => (value ? `${t(`${NS}.text_text`, "•••• ••••")} ${value}` : null);
  const restDays = id.hasRestDays === true ? t(`${NS}.text_rest_days_yes`, "Weekly rest day applies")
    : id.hasRestDays === false ? t(`${NS}.text_rest_days_no`, "No weekly rest day (continuous operations)") : null;
  return {
    ...record.metadata,
    id: record.id,
    employeeCode: record.employeeCode,
    workEmail: record.workEmail,
    category: record.category,
    joiningDate: record.joiningDate,
    gender: labelOf("PL_GENDER", id.gender ?? record.metadata?.gender),
    bloodGroup: labelOf("PL_BLOOD_GROUP", id.bloodGroup),
    maritalStatus: labelOf("PL_MARITAL_STATUS", id.maritalStatus),
    nationality: countryName(id.nationality, locale),
    dateOfBirth: id.dateOfBirth ?? null,
    pan: last4(id.panLast4),
    aadhaar: id.aadhaarLast4 ?? null,
    uan: id.uan ?? null,
    esicNumber: id.esicNumber ?? null,
    personalEmail: id.personalEmail ?? null,
    phone: id.mobile ?? (record.metadata?.phone as string | undefined) ?? null,
    presentAddress: id.presentAddress ?? null,
    permanentAddress: id.permanentAddress ?? null,
    emergencyContactName: [id.emergencyContactName, id.emergencyContactRelation ? `(${id.emergencyContactRelation})` : null].filter(Boolean).join(" ") || null,
    emergencyContactPhone: id.emergencyContactPhone ?? null,
    legalEntityName: id.legalEntityName ?? null,
    employmentCategory: id.workerCategory ?? null,
    shiftName: id.shiftName ?? null,
    weeklyOff: restDays,
    basicSalary: record.basicSalary?.amount ?? null,
    currency: record.basicSalary?.currency ?? record.currency ?? null,
    salaryMasking: record.salaryMasked ? t(`${NS}.text_salary_masked`, "Masked for your role") : t(`${NS}.text_salary_visible`, "Visible to your role"),
    activeLoans: id.activeLoans ?? null,
    bankName: id.bankName ?? null,
    bankIfsc: id.bankIfsc ?? null,
    accountNumber: id.bankAccountLast4 ?? null,
    paymentMode: id.bankName && id.bankAccountLast4 ? t(`${NS}.text_bank_transfer`, "Bank transfer") : null,
  };
}

/** The employee record from a GET /api/v1/people/:id body: fields on `data` (current contract) or `data.attributes`. */
export function parseRecord(json: unknown): EmployeeRecord | null {
  const data = (json as { data?: Record<string, unknown> } | null)?.data;
  if (!data || typeof data.id !== "string") return null;
  const fields = (data.attributes && typeof data.attributes === "object" ? data.attributes : data) as Record<string, unknown>;
  return { ...fields, id: data.id, version: data.version } as EmployeeRecord;
}

/** Loads GET /api/v1/people/:id once per open dossier and merges it over the directory row. */
export function useDossierRecord(employee: DossierEmployee | null, employeeRef: string | null, t: DossierT, locale?: string): DossierEmployee | null {
  const [loaded, setLoaded] = useState<Loaded>({ record: null, failed: false });
  useEffect(() => {
    if (!employeeRef) return;
    let active = true;
    fetch(`/api/v1/people/${encodeURIComponent(employeeRef)}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((json) => {
        if (!active) return;
        // GET /api/v1/people/:id returns the record's fields on `data` itself (ok() spreads the attributes).
        const data = parseRecord(json);
        setLoaded(data ? { record: data, failed: false } : { record: null, failed: true });
      })
      .catch(() => { if (active) setLoaded({ record: null, failed: true }); });
    return () => { active = false; };
  }, [employeeRef]);
  if (!employee) return null;
  if (!loaded.record) return employee;
  return { ...employee, details: { ...(employee.details ?? {}), ...dossierDetails(loaded.record, t, locale) } };
}
