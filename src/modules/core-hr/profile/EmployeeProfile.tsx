"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, CalendarClock, GitBranch, Pencil, Printer } from "lucide-react";
import CareerHistory, { careerDuration, fetchCareer, formatDay, movementLabel } from "@/components/People/CareerHistory";
import EmploymentTimeline from "@/components/People/EmploymentTimeline";
import { useTranslation } from "@/context/I18nContext";
import { launchAction } from "@/lib/action-launcher";
import { currencyDigits, formatMoney } from "@/lib/currencies";
import { downloadPrintableDocument } from "@/utils/exportUtils";
import { openDocuments } from "@/modules/documents/launcher";
import { Alert, Avatar, Badge, Button, Details, EmptyState, ErrorState, Panel, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import {
  apiMessage, formatDate, formatDateTime, humanise, STATUS_LABELS, statusLabel, tenure, useDocuments, useDossier, useEmployee, useTimeline,
  type ApiError, type EmployeeIdentity, type EmployeeRecord,
} from "../data";
import { DocumentsTable } from "../sections/Registers";
import type { PersonRow } from "../sections/Directory";
import { FilledField } from "@/components/Common/FilledField";
import styles from "./EmployeeProfile.module.css";
import EmployeeMasterTabs from "./EmployeeMasterTabs";
import { PEOPLE_CHANGED_EVENT } from "./master-data";
import own from './EmployeeProfile.module.css';
import { notAvailableText } from "@/lib/not-available";

const NS = "modules.CoreHr.Profile";
const HTTP_FORBIDDEN = 403;
const MONTHLY_DIGITS_BASE = 10;
const ACTIVITY_LIMIT = 20;
const SECTIONS = [
  { id: "summary" }, { id: "job" }, { id: "career" }, { id: "personal" }, { id: "contact" }, { id: "statutory" },
  { id: "currency" }, { id: "visa" }, { id: "custom" }, { id: "family" }, { id: "documents" }, { id: "activity" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];
/** A profile section a caller can open the profile at. */
export type ProfileSection = SectionId;

type Props = {
  person: PersonRow;
  organisation: string;
  canEdit: boolean;
  showCareer: boolean;
  onBack: () => void;
  onEdit: () => void;
  onOpenManager: (code: string) => void;
  /** Section to open first (default: summary). */
  initialSection?: SectionId;
};

const text = (value: unknown): string | null => (value === null || value === undefined || String(value).trim() === "" ? null : String(value));

/** Overlays the employee record's typed columns on its form metadata, so the screen shows what the record holds. */
function withIdentity(meta: Record<string, unknown>, identity: EmployeeIdentity | undefined): Record<string, unknown> {
  if (!identity) return meta;
  const pairs: Array<[string, unknown]> = [
    ["dateOfBirth", identity.dateOfBirth], ["uan", identity.uan], ["esiIp", identity.esicNumber], ["aadhaarLast4", identity.aadhaarLast4],
    ["bankName", identity.bankName], ["ifsc", identity.bankIfsc], ["emergencyName", identity.emergencyContactName],
    ["emergencyPhone", identity.emergencyContactPhone], ["emergencyRelation", identity.emergencyContactRelation],
    ["workerCategory", identity.workerCategory], ["otEligibility", identity.otEligibility], ["hasRestDays", identity.hasRestDays],
  ];
  const merged = { ...meta };
  for (const [key, value] of pairs) if (text(value) !== null) merged[key] = value;
  return merged;
}

export default function EmployeeProfile({ person, organisation, canEdit, showCareer, onBack, onEdit, onOpenManager, initialSection }: Props) {
  const { t, locale } = useTranslation();
  const [section, setSection] = useState<SectionId>(initialSection ?? "summary");
  const recordId = person.sample ? null : person.id;
  const record = useEmployee(recordId);
  const status = STATUS_LABELS[person.status];
  const statusText = statusLabel(t, person.status);
  const notRecorded = t(NS, "not_recorded");
  const sections = SECTIONS.filter((item) => showCareer || item.id !== "career");
  // Typed columns of the employee record win over the free-form form metadata.
  const meta = withIdentity((record.data?.metadata ?? {}) as Record<string, unknown>, record.data?.identity);
  const refreshRecord = record.mutate;
  useEffect(() => {
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<{ employeeId?: string }>).detail?.employeeId === recordId) void refreshRecord();
    };
    window.addEventListener(PEOPLE_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(PEOPLE_CHANGED_EVENT, onChanged);
  }, [recordId, refreshRecord]);

  async function print() {
    const career = recordId && showCareer ? await fetchCareer(recordId) : null;
    const stints = career && "data" in career ? [...career.data.view.stints].reverse() : [];
    const profile: Record<string, string> = {
      [t(NS, "l_employee_code")]: person.employee_code,
      [t(NS, "l_full_name")]: person.name,
      [t(NS, "l_designation")]: text(person.designation) ?? notRecorded,
      [t(NS, "l_department")]: text(person.department) ?? notRecorded,
      [t(NS, "l_location")]: text(person.location) ?? notRecorded,
      [t(NS, "l_status")]: statusText,
      [t(NS, "l_work_email")]: person.work_email ?? notRecorded,
      [t(NS, "l_joining_date")]: formatDate(person.joining_date, locale) || notRecorded,
      [t(NS, "l_reporting_manager")]: person.manager_name ?? notRecorded,
    };
    if (career && "data" in career) profile[t(NS, "l_time_in_group")] = careerDuration(t, career.data.view.totals.months);
    const escape = (value: string) => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
    downloadPrintableDocument(
      escape(t(NS, "print_title", { name: person.name, code: person.employee_code })),
      Object.fromEntries(Object.entries(profile).map(([key, value]) => [key, escape(value)])),
      [t(NS, "l_from"), t(NS, "l_to"), t(NS, "l_company"), t(NS, "l_designation"), t(NS, "print_dept_location"), t(NS, "print_move")],
      stints.length ? stints.map((stint) => [
        formatDay(stint.effectiveFrom, locale), stint.current ? t(NS, "present") : formatDay(stint.endsOn, locale), (stint.companyPath.join(" › ") || notRecorded),
        [stint.designation, stint.grade].filter(Boolean).join(" · ") || notRecorded, [stint.department, stint.location].filter(Boolean).join(" · ") || notRecorded,
        movementLabel(t, stint.movementType),
      ].map(escape)) : [[t(NS, "print_no_history"), "", "", "", "", ""]],
      { organisation },
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.topBar}>
        <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>{t(NS, "back")}</Button>
      </div>
      <header className={styles.header}>
        <Avatar name={person.name} size={56} />
        <div className={styles.identity}>
          <div className={styles.nameRow}>
            <h1 className={ui.pageTitle}>{person.name}</h1>
            <Badge tone={status.tone} dot>{statusText}</Badge>
            {person.sample && <Badge tone="warning">{t(NS, "sample")}</Badge>}
          </div>
          <p className={styles.headline}>{[text(person.designation), text(person.department), text(person.location)].filter(Boolean).join(" · ") || t(NS, "no_role")}</p>
          <p className={styles.metaLine}>
            <span className={ui.mono}>{person.employee_code}</span>
            {person.joining_date && <span>{t(NS, "joined", { date: formatDate(person.joining_date, locale) })} · {tenure(t, person.joining_date)}</span>}
            {person.manager_name && <span>{t(NS, "reports_to")} {person.manager_code ? <button type="button" className={styles.inlineLink} onClick={() => onOpenManager(person.manager_code!)}>{person.manager_name}</button> : person.manager_name}</span>}
          </p>
        </div>
        <div className={cx(ui.actions, styles.headerActions)}>
          {!person.sample && <Button icon={CalendarClock} onClick={() => launchAction("oneOnOne", { participant: person.name })}>{t(NS, "schedule_one_on_one")}</Button>}
          <Button icon={Printer} onClick={() => void print()}>{t(NS, "print_dossier")}</Button>
          {canEdit && !person.sample && <Button variant="primary" icon={Pencil} onClick={onEdit}>{t(NS, "edit")}</Button>}
        </div>
      </header>

      {person.sample && <Alert tone="warning">{t(NS, "sample_alert")}</Alert>}

      <div className={styles.body}>
        <nav className={styles.nav} aria-label={t(NS, "sections_aria")}>
          <FilledField as="select" compact id="profile-section" className={styles.navSelect} label={t(NS, "section")} value={section} onChange={(event) => setSection(event.target.value as SectionId)}>
            {sections.map((item) => <option key={item.id} value={item.id}>{t(NS, `section_${item.id}`)}</option>)}
          </FilledField>
          <ul className={styles.navList}>
            {sections.map((item) => (
              <li key={item.id}>
                <button type="button" className={styles.navItem} aria-current={section === item.id ? "page" : undefined} onClick={() => setSection(item.id)}>
                  {item.id === "career" && <GitBranch size={14} aria-hidden="true" />}{t(NS, `section_${item.id}`)}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className={styles.content}>
          {person.sample ? <SampleSummary person={person} /> : record.error ? <ErrorState message={apiMessage(t, record.error)} onRetry={() => void record.mutate()} /> : record.isLoading ? <Panel><SkeletonRows rows={5} columns={3} /></Panel> : (
            <>
              {section === "summary" && <Summary person={person} record={record.data!} meta={meta} />}
              {section === "job" && <Job person={person} record={record.data!} meta={meta} onOpenManager={onOpenManager} />}
              {section === "career" && <Panel title={t(NS, "section_career")} subtitle={t(NS, "career_subtitle")}><CareerHistory employeeRef={person.id} /></Panel>}
              {section === "career" && <Panel title={t(NS, "movements_title")} subtitle={t(NS, "movements_subtitle")}><EmploymentTimeline employeeId={person.id} /></Panel>}
              {section === "personal" && <Personal meta={meta} />}
              {section === "contact" && <Contact employeeId={person.id} meta={meta} />}
              {section === "statutory" && <Statutory employeeId={person.id} />}
              {(section === "currency" || section === "visa" || section === "custom") && <EmployeeMasterTabs employeeId={person.id} tab={section} canEdit={canEdit} />}
              {section === "family" && <Family employeeId={person.id} meta={meta} />}
              {section === "documents" && <EmployeeDocuments code={person.employee_code} />}
              {section === "activity" && <Activity employeeId={person.id} />}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function SampleSummary({ person }: { person: PersonRow }) {
  const { t } = useTranslation();
  return (
    <Panel title={t(NS, "directory_details")}>
      <Details items={[
        { label: t(NS, "l_employee_code"), value: person.employee_code }, { label: t(NS, "l_designation"), value: text(person.designation) },
        { label: t(NS, "l_department"), value: text(person.department) }, { label: t(NS, "l_location"), value: text(person.location) },
        { label: t(NS, "l_reporting_manager"), value: person.manager_name }, { label: t(NS, "l_worker_class"), value: person.worker_class },
      ]} />
    </Panel>
  );
}

function Summary({ person, record, meta }: { person: PersonRow; record: EmployeeRecord; meta: Record<string, unknown> }) {
  const { t, locale } = useTranslation();
  return (
    <div className={styles.stack}>
      <Panel title={t(NS, "at_a_glance")}>
        <Details items={[
          { label: t(NS, "l_designation"), value: text(record.designation) ?? text(person.designation) },
          { label: t(NS, "l_department"), value: text(record.department) ?? text(person.department) },
          { label: t(NS, "l_location"), value: text(record.location) ?? text(person.location) },
          { label: t(NS, "l_reporting_manager"), value: person.manager_name },
          { label: t(NS, "l_joining"), value: formatDate(record.joiningDate, locale) },
          { label: t(NS, "l_service"), value: tenure(t, record.joiningDate) },
          { label: t(NS, "l_work_email"), value: record.workEmail },
          { label: t(NS, "l_mobile"), value: text(meta.mobile) },
          { label: t(NS, "l_worker_category"), value: text(meta.workerCategory) ?? humanise(record.category) },
        ]} />
      </Panel>
    </div>
  );
}

function Job({ person, record, meta, onOpenManager }: { person: PersonRow; record: EmployeeRecord; meta: Record<string, unknown>; onOpenManager: (code: string) => void }) {
  const { t, locale } = useTranslation();
  return (
    <div className={styles.stack}>
      <Panel title={t(NS, "position")}>
        <Details items={[
          { label: t(NS, "l_designation"), value: text(record.designation) },
          { label: t(NS, "l_department"), value: text(record.department) },
          { label: t(NS, "l_location"), value: text(record.location) },
          { label: t(NS, "l_band"), value: person.band },
          { label: t(NS, "l_worker_class"), value: person.worker_class ?? text(meta.workerClass) },
          { label: t(NS, "l_worker_category"), value: text(meta.workerCategory) },
          { label: t(NS, "l_status"), value: humanise(record.status) },
          { label: t(NS, "l_joining"), value: formatDate(record.joiningDate, locale) },
          { label: t(NS, "l_effective_from"), value: formatDate(text(meta.effectiveFrom), locale) },
        ]} />
      </Panel>
      <Panel title={t(NS, "reporting")}>
        <Details items={[
          { label: t(NS, "l_reporting_manager"), value: person.manager_name ? (person.manager_code ? <button type="button" className={styles.inlineLink} onClick={() => onOpenManager(person.manager_code!)}>{person.manager_name}</button> : person.manager_name) : null },
          { label: t(NS, "l_manager_code"), value: person.manager_code },
        ]} />
      </Panel>
      <Panel title={t(NS, "time_pay_rules")}>
        <Details items={[
          { label: t(NS, "l_shift"), value: text(meta.assignedShift) },
          { label: t(NS, "l_overtime"), value: humanise(text(meta.otEligibility)) },
          { label: t(NS, "l_rest_days"), value: meta.hasRestDays === undefined || meta.hasRestDays === null ? null : t(NS, meta.hasRestDays ? "yes" : "no") },
          { label: t(NS, "l_salary_scope"), value: text(meta.salaryLocationScope) },
          { label: t(NS, "l_basic_salary"), value: record.salaryMasked ? `${t(NS, "restricted")}${record.currency ? ` · ${t(NS, "paid_in", { currency: record.currency })}` : ""}` : record.basicSalary ? t(NS, "per_month", { amount: formatMoney(record.basicSalary.minor ?? Math.round(Number(record.basicSalary.amount) * MONTHLY_DIGITS_BASE ** currencyDigits(record.basicSalary.currency)), record.basicSalary.currency) }) : null },
        ]} />
      </Panel>
    </div>
  );
}

function Personal({ meta }: { meta: Record<string, unknown> }) {
  const { t, locale } = useTranslation();
  return (
    <div className={styles.stack}>
      <Panel title={t(NS, "identity")}>
        <Details items={[
          { label: t(NS, "l_legal_name"), value: text(meta.fullLegalName) ?? text(meta.fullName) },
          { label: t(NS, "l_name_bank"), value: text(meta.nameAsPerBank) },
          { label: t(NS, "l_former_name"), value: text(meta.formerName) },
          { label: t(NS, "l_gender"), value: text(meta.gender) },
          { label: t(NS, "l_dob"), value: formatDate(text(meta.dateOfBirth), locale) },
          { label: t(NS, "l_blood_group"), value: text(meta.bloodGroup) },
          { label: t(NS, "l_nationality"), value: text(meta.nationality) },
          { label: t(NS, "l_birth_place"), value: text(meta.placeOfBirth) },
          { label: t(NS, "l_mother_tongue"), value: text(meta.motherTongue) },
          { label: t(NS, "l_social_category"), value: text(meta.socialCategory) },
          { label: t(NS, "l_disability"), value: meta.isDifferentlyAbled === true ? `${t(NS, "yes")}${meta.disabilityType ? ` · ${meta.disabilityType}` : ""}${meta.disabilityPercent ? ` · ${meta.disabilityPercent}%` : ""}` : meta.isDifferentlyAbled === false ? t(NS, "no") : null },
        ]} />
      </Panel>
      <Panel title={t(NS, "family")}>
        <Details items={[
          { label: t(NS, "l_marital"), value: text(meta.maritalStatus) },
          { label: t(NS, "l_marriage_date"), value: formatDate(text(meta.marriageDate), locale) },
          { label: t(NS, "l_father"), value: text(meta.fatherName) },
          { label: t(NS, "l_mother"), value: text(meta.motherName) },
          { label: t(NS, "l_spouse"), value: text(meta.spouseName) },
        ]} />
      </Panel>
      <Panel title={t(NS, "education_experience")} flush>
        <RecordList empty={t(NS, "no_qualifications")} rows={Array.isArray(meta.education) ? meta.education as Array<Record<string, unknown>> : []}
          columns={[[t(NS, "l_level"), "level"], [t(NS, "l_degree"), "degree"], [t(NS, "l_institute"), "institute"], [t(NS, "l_year"), "passingYear"], [t(NS, "l_score"), "score"]]} />
        <div className={styles.divider} />
        <RecordList empty={t(NS, "no_experience")} rows={Array.isArray(meta.experience) ? meta.experience as Array<Record<string, unknown>> : []}
          columns={[[t(NS, "l_employer"), "employer"], [t(NS, "l_designation"), "designation"], [t(NS, "l_from"), "fromDate"], [t(NS, "l_to"), "toDate"], [t(NS, "l_reason_leaving"), "reasonForLeaving"]]} />
      </Panel>
    </div>
  );
}

function RecordList({ rows, columns, empty }: { rows: Array<Record<string, unknown>>; columns: Array<[string, string]>; empty: string }) {
  const { locale } = useTranslation();
  const filled = rows.filter((row) => columns.some(([, key]) => text(row[key])));
  if (filled.length === 0) return <p className={styles.emptyLine}>{empty}</p>;
  return (
    <PagedRows rows={filled}>{(pageRows, pager) => (<><div className={ui.tableWrap}>
      <table className={ui.table}>
        <thead><tr>{columns.map(([label]) => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{pageRows.map((row, index) => <tr key={index}>{columns.map(([label, key]) => <td key={label}>{/date|Date/.test(key) ? formatDate(text(row[key]), locale) || notAvailableText(locale) : text(row[key]) ?? notAvailableText(locale)}</td>)}</tr>)}</tbody>
      </table>
    </div>{pager}</>)}</PagedRows>
  );
}

/** A dossier resource as a list; 403 shows an access message rather than an error. */
function DossierList({ resource, employeeId, title, fields, empty }: { resource: string; employeeId: string; title: string; fields: Array<[string, string]>; empty: string }) {
  const { t } = useTranslation();
  const rows = useDossier(resource, employeeId);
  const forbidden = (rows.error as ApiError | undefined)?.status === HTTP_FORBIDDEN;
  return (
    <Panel title={title} flush>
      {forbidden ? <EmptyState title={t(NS, "no_access_title")}>{t(NS, "no_access_body")}</EmptyState>
        : rows.error ? <div className={own.dynPadding} ><ErrorState message={apiMessage(t, rows.error)} onRetry={() => void rows.mutate()} /></div>
        : rows.isLoading ? <SkeletonRows rows={2} columns={3} />
        : <RecordList empty={empty} rows={(rows.data ?? []).map((row) => ({ ...(row.attributes ?? {}), ...row }))} columns={fields} />}
    </Panel>
  );
}

function Contact({ employeeId, meta }: { employeeId: string; meta: Record<string, unknown> }) {
  const { t } = useTranslation();
  const address = [text(meta.presentAddr1), text(meta.presentAddr2), text(meta.presentCity), text(meta.presentDistrict), text(meta.presentState), text(meta.presentPin), text(meta.presentCountry)].filter(Boolean).join(", ");
  return (
    <div className={styles.stack}>
      <Panel title={t(NS, "contact_record")}>
        <Details items={[
          { label: t(NS, "l_mobile"), value: text(meta.mobile) },
          { label: t(NS, "l_alt_mobile"), value: text(meta.altMobile) },
          { label: t(NS, "l_personal_email"), value: text(meta.personalEmail) },
          { label: t(NS, "l_work_email"), value: text(meta.officialEmail) ?? text(meta.workEmail) },
          { label: t(NS, "l_present_address"), value: address || null },
          { label: t(NS, "l_permanent_address"), value: meta.permanentSameAsPresent === true ? t(NS, "same_as_present") : text(meta.permanentAddress) },
          { label: t(NS, "l_emergency"), value: [text(meta.emergencyName) ?? text(meta.emergencyContactName), text(meta.emergencyRelation), text(meta.emergencyPhone) ?? text(meta.emergencyContactPhone)].filter(Boolean).join(" · ") || null },
          { label: t(NS, "l_emergency_2"), value: [text(meta.emergencySecondaryName), text(meta.emergencySecondaryRelation), text(meta.emergencySecondaryPhone)].filter(Boolean).join(" · ") || null },
        ]} />
      </Panel>
      <DossierList resource="contacts" employeeId={employeeId} title={t(NS, "contact_records")} empty={t(NS, "no_contact_records")} fields={[[t(NS, "l_type"), "contactType"], [t(NS, "l_value"), "value"], [t(NS, "l_city"), "city"], [t(NS, "l_state"), "state"]]} />
      <DossierList resource="emergency" employeeId={employeeId} title={t(NS, "emergency_contacts")} empty={t(NS, "no_emergency_contacts")} fields={[[t(NS, "l_name"), "name"], [t(NS, "l_relationship"), "relationship"], [t(NS, "l_phone"), "phone"], [t(NS, "l_alt_phone"), "alternatePhone"]]} />
    </div>
  );
}

function Statutory({ employeeId }: { employeeId: string }) {
  const { t } = useTranslation();
  return (
    <div className={styles.stack}>
      <DossierList resource="tax" employeeId={employeeId} title={t(NS, "tax_ids")} empty={t(NS, "no_tax_ids")} fields={[[t(NS, "l_pan"), "taxIdentifier"], [t(NS, "l_fy"), "financialYear"], [t(NS, "l_regime"), "regime"], [t(NS, "l_residency"), "residencyStatus"]]} />
      <DossierList resource="bank" employeeId={employeeId} title={t(NS, "bank_accounts")} empty={t(NS, "no_bank")} fields={[[t(NS, "l_holder"), "accountHolder"], [t(NS, "l_bank"), "bankName"], [t(NS, "l_branch"), "branch"], [t(NS, "l_account"), "accountNumber"], [t(NS, "l_ifsc"), "routingCode"], [t(NS, "l_type"), "accountType"]]} />
      <DossierList resource="employments" employeeId={employeeId} title={t(NS, "contracts")} empty={t(NS, "no_contracts")} fields={[[t(NS, "l_contract_type"), "contractType"], [t(NS, "l_from"), "effectiveFrom"], [t(NS, "l_to"), "effectiveTo"], [t(NS, "l_reference"), "contractReference"]]} />
    </div>
  );
}

function Family({ employeeId, meta }: { employeeId: string; meta: Record<string, unknown> }) {
  const { t } = useTranslation();
  return (
    <div className={styles.stack}>
      <DossierList resource="dependants" employeeId={employeeId} title={t(NS, "dependants_nominees")} empty={t(NS, "no_dependants")} fields={[[t(NS, "l_name"), "name"], [t(NS, "l_relationship"), "relationship"], [t(NS, "l_dob"), "birthDate"], [t(NS, "l_insured"), "insured"], [t(NS, "l_nomination"), "nominationPercent"]]} />
      <Panel title={t(NS, "form_dependants")} flush>
        <RecordList empty={t(NS, "none_on_form")} rows={Array.isArray(meta.dependants) ? meta.dependants as Array<Record<string, unknown>> : []} columns={[[t(NS, "l_name"), "name"], [t(NS, "l_relation"), "relation"], [t(NS, "l_dob"), "dob"], [t(NS, "l_gender"), "gender"]]} />
        <div className={styles.divider} />
        <RecordList empty={t(NS, "no_nominees")} rows={Array.isArray(meta.nominees) ? meta.nominees as Array<Record<string, unknown>> : []} columns={[[t(NS, "l_nominee"), "name"], [t(NS, "l_relation"), "relation"], [t(NS, "l_scheme"), "scheme"], [t(NS, "l_share"), "sharePercent"]]} />
      </Panel>
    </div>
  );
}

function EmployeeDocuments({ code }: { code: string }) {
  const { t } = useTranslation();
  const documents = useDocuments();
  const rows = useMemo(() => (documents.data ?? []).filter((row) => row.employee_code === code), [documents.data, code]);
  return (
    <Panel title={t(NS, "section_documents")} subtitle={t(NS, "documents_subtitle")} flush>
      <DocumentsTable rows={rows} loading={documents.isLoading} error={documents.error ? apiMessage(t, documents.error) : null} onRetry={() => void documents.mutate()} total={rows.length} showEmployee={false} />
    </Panel>
  );
}

function Activity({ employeeId }: { employeeId: string }) {
  const { t, locale } = useTranslation();
  const timeline = useTimeline(employeeId);
  const rows = timeline.data?.auditTrail ?? [];
  let body: ReactNode;
  if (timeline.error) body = <div className={own.dynPadding} ><ErrorState message={apiMessage(t, timeline.error)} onRetry={() => void timeline.mutate()} /></div>;
  else if (timeline.isLoading) body = <SkeletonRows rows={4} columns={3} />;
  else if (rows.length === 0) body = <EmptyState title={t(NS, "activity_empty_title")}>{t(NS, "activity_empty_body")}</EmptyState>;
  else body = (
    <ol className={styles.activity}>
      {rows.map((row) => (
        <li key={row.id}>
          <span className={styles.activityWhen}>{formatDateTime(row.created_at, locale)}</span>
          <span className={styles.activityWhat}>{humanise(row.action)}</span>
          {row.reason && <span className={styles.activityWhy}>{row.reason}</span>}
        </li>
      ))}
    </ol>
  );
  return <Panel title={t(NS, "section_activity")} subtitle={t(NS, "activity_subtitle", { count: ACTIVITY_LIMIT })} flush>{body}</Panel>;
}
