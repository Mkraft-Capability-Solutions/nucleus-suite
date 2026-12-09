"use client";

import { CalendarDays, Mail, MapPin, Pencil, Printer, UserRound } from "lucide-react";
import { DialogButton, Eyebrow, FactList, Pill, SummaryHeadline, initials, type Fact } from "@/components/ui/dialog-kit";
import { pick, type DossierEmployee, type DossierT } from "./DossierPanels";
import styles from "./DossierViewer.module.css";

const NS = "components.Workspace.EmployeeDossierModal";

/** Whole months between an ISO date and today, or null when the date is missing or in the future. */
export function monthsSince(iso: string | null, today: Date = new Date()): number | null {
  if (!iso) return null;
  const start = new Date(iso);
  if (Number.isNaN(start.getTime()) || start > today) return null;
  return (today.getFullYear() - start.getFullYear()) * 12 + (today.getMonth() - start.getMonth()) - (today.getDate() < start.getDate() ? 1 : 0);
}

function formatDate(iso: string | null, locale: string | undefined): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium" }).format(date);
}

/**
 * The dossier's sticky side summary: identity, status, key dates and quick actions. Values come only from the loaded
 * employee record; missing values say "Not recorded".
 */
export function DossierSummary({ employee, t, locale, onPrint, onEdit }: {
  employee: DossierEmployee;
  t: DossierT;
  locale: string | undefined;
  onPrint: () => void;
  onEdit?: () => void;
}) {
  const d = employee.details ?? {};
  const missing = t(`${NS}.text_not_recorded`, "Not recorded");
  const name = pick(employee.name) ?? missing;
  const status = pick(employee.status, d.status);
  const joined = pick(employee.joiningDate, d.joiningDate);
  const months = monthsSince(joined);
  const facts: Fact[] = [
    { id: "role", label: t(`${NS}.text_designation`, "Designation"), value: pick(employee.role, employee.designation, d.designation) ?? missing },
    { id: "dept", label: t(`${NS}.text_department`, "Department"), value: pick(employee.dept, employee.department, d.department) ?? missing },
    { id: "manager", label: t(`${NS}.text_reporting_manager`, "Reporting Manager"), value: pick(employee.manager, d.managerName) ?? missing },
    { id: "location", label: <span className={styles.factIcon}><MapPin size={14} aria-hidden="true" />{t(`${NS}.text_work_location_plant`, "Work Location / Plant")}</span>, value: pick(employee.location, d.locationName) ?? missing },
    { id: "email", label: <span className={styles.factIcon}><Mail size={14} aria-hidden="true" />{t(`${NS}.text_work_email`, "Work Email")}</span>, value: pick(employee.workEmail, employee.email, d.workEmail) ?? missing },
    { id: "joined", label: <span className={styles.factIcon}><CalendarDays size={14} aria-hidden="true" />{t(`${NS}.text_date_of_joining`, "Date of Joining")}</span>, value: formatDate(joined, locale) ?? missing },
  ];
  return (
    <>
      <div className={styles.identity}>
        <span className={styles.bigAvatar} aria-hidden="true">{name === missing ? <UserRound size={28} /> : initials(name, locale)}</span>
        <div className={styles.identityText}>
          <p className={styles.identityName} title={name}>{name}</p>
          <p className={styles.identityCode}>{pick(employee.employeeCode, d.employeeCode, employee.id) ?? missing}</p>
        </div>
      </div>
      {status ? <span><Pill tone={status.toLowerCase() === "active" ? "ok" : "neutral"}>{status}</Pill></span> : null}
      {months !== null ? (
        <SummaryHeadline eyebrow={t(`${NS}.text_tenure`, "Time with the organisation")} value={Math.floor(months / 12)}
          unit={t(`${NS}.text_tenure_unit`, "{years, plural, one {year} other {years}}, {months, plural, one {# month} other {# months}}", { years: Math.floor(months / 12), months: months % 12 })} />
      ) : null}
      <Eyebrow>{t(`${NS}.text_at_a_glance`, "At a glance")}</Eyebrow>
      <FactList items={facts} label={t(`${NS}.text_at_a_glance`, "At a glance")} />
      <div className={styles.quick}>
        <DialogButton icon={Printer} onClick={onPrint}>{t(`${NS}.text_print_dossier`, "Print Dossier")}</DialogButton>
        {onEdit ? <DialogButton icon={Pencil} onClick={onEdit}>{t(`${NS}.text_edit_profile`, "Edit Profile")}</DialogButton> : null}
      </div>
    </>
  );
}
