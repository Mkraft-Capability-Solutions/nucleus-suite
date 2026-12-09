"use client";

import { useState } from "react";
import { Eye, EyeOff, Stamp } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { VISA_ENTRY_TYPES, type EmployeeMasterView } from "@/lib/employee-master/contract";
import styles from "../EmployeeMasterPanel.module.css";
import { ExpiryPill, FormField, NS, TextInput, useDateText, ViewItem } from "./fields";
import { IsoField, Section, useIsoText, type EditApi } from "./sections";

/** A visa or passport number: full value only when the server returned it (employee.visa.read or employee.write), revealed on demand. */
function SecretNumberValue({ number, last4, kind }: { number: string | null; last4: string | null; kind: "visa" | "passport" }) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const masked = t(`${NS}.visa_masked`, { last4: last4 ?? "" });
  if (number === null) {
    return <span className={styles.inlineValue}>{masked}<span className={styles.subtle}>{t(`${NS}.visa_hidden_hint`)}</span></span>;
  }
  const suffix = kind === "passport" ? "_passport" : "";
  const label = revealed ? t(`${NS}.hide_label${suffix}`) : t(`${NS}.reveal_label${suffix}`);
  return (
    <span className={styles.inlineValue}>
      <span aria-live="polite">{revealed ? number : masked}</span>
      <button type="button" className={styles.revealBtn} aria-pressed={revealed} aria-label={label} title={label} onClick={() => setRevealed((value) => !value)}>
        {revealed ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
        {revealed ? t(`${NS}.hide`) : t(`${NS}.reveal`)}
      </button>
    </span>
  );
}

function DateWithPill({ value, today }: { value: string | null; today: string }) {
  const date = useDateText();
  const text = date(value);
  if (!text) return null;
  return <span className={styles.inlineValue}>{text}<ExpiryPill expiry={value} today={today} /></span>;
}

type DateKey = "visaIssueDate" | "visaExpiryDate" | "workPermitExpiryDate" | "passportIssueDate" | "passportExpiryDate";
type TextKey = "visaType" | "workPermitNumber" | "visaNumber" | "passportNumber";

function DateField({ edit, field, required = false }: { edit: EditApi; field: DateKey; required?: boolean }) {
  const { t } = useTranslation();
  const path = `visa.${field}`;
  return (
    <FormField path={path} label={t(`${NS}.field_${field}`)} required={required} error={edit.errors[path]}>
      {(aria) => <TextInput aria={aria} type="date" value={edit.draft[field]} onChange={(value) => edit.update(field, value, path)} />}
    </FormField>
  );
}

/** Max lengths mirror the contract (visaType / workPermitNumber 60, visaNumber 40). */
const TEXT_MAX: Record<TextKey, number> = { visaType: 60, workPermitNumber: 60, visaNumber: 40, passportNumber: 40 };

function TextField({ edit, field, required = false, hint }: { edit: EditApi; field: TextKey; required?: boolean; hint?: string }) {
  const { t } = useTranslation();
  const path = `visa.${field}`;
  return (
    <FormField path={path} label={t(`${NS}.field_${field}`)} required={required} error={edit.errors[path]} hint={hint}>
      {(aria) => <TextInput aria={aria} value={edit.draft[field]} maxLength={TEXT_MAX[field]} onChange={(value) => edit.update(field, value, path)} />}
    </FormField>
  );
}

export function VisaSection({ view, edit, today }: { view: EmployeeMasterView; edit: EditApi | null; today: string }) {
  const { t } = useTranslation();
  const iso = useIsoText();
  const date = useDateText();
  const { visa } = view;
  const entryLabel = (entry: (typeof VISA_ENTRY_TYPES)[number] | null) => (entry ? t(`${NS}.entry_${entry}`) : null);

  if (!edit) {
    // Someone working in their home country needs no visa: rows without a value are left out, and when nothing at
    // all is on record the section says so in one line instead of listing blanks.
    const relaxed = !visa.isExpatriate;
    const hasPassport = visa.passportNumber !== null || visa.passportNumberLast4 !== null || visa.passportExpiryDate !== null;
    const hasVisa = visa.visaType !== null || visa.visaNumber !== null || visa.visaNumberLast4 !== null || visa.visaExpiryDate !== null || visa.workPermitNumber !== null;
    if (relaxed && !hasPassport && !hasVisa) {
      return (
        <Section icon={<Stamp size={16} />} title={t(`${NS}.section_visa`)}>
          <p className={styles.notice}>{t(`${NS}.visa_not_required`)}</p>
        </Section>
      );
    }
    return (
      <Section icon={<Stamp size={16} />} title={t(`${NS}.section_visa`)}>
        <dl className={styles.dl}>
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_passportNumber`)} value={visa.passportNumber !== null || visa.passportNumberLast4 !== null ? <SecretNumberValue number={visa.passportNumber} last4={visa.passportNumberLast4} kind="passport" /> : null} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_passportIssuingCountry`)} value={iso.country(visa.passportIssuingCountry)} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_passportIssueDate`)} value={date(visa.passportIssueDate)} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_passportExpiryDate`)} value={visa.passportExpiryDate ? <DateWithPill value={visa.passportExpiryDate} today={today} /> : null} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_visaType`)} value={visa.visaType} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_visaNumber`)} value={visa.visaNumber !== null || visa.visaNumberLast4 !== null ? <SecretNumberValue number={visa.visaNumber} last4={visa.visaNumberLast4} kind="visa" /> : null} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_visaIssuingCountry`)} value={iso.country(visa.visaIssuingCountry)} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_visaIssueDate`)} value={date(visa.visaIssueDate)} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_visaExpiryDate`)} value={visa.visaExpiryDate ? <DateWithPill value={visa.visaExpiryDate} today={today} /> : null} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_visaEntryType`)} value={entryLabel(visa.visaEntryType)} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_workPermitNumber`)} value={visa.workPermitNumber} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_workPermitExpiryDate`)} value={visa.workPermitExpiryDate ? <DateWithPill value={visa.workPermitExpiryDate} today={today} /> : null} />
          <ViewItem hideEmpty={relaxed} label={t(`${NS}.field_dependentVisaCount`)} value={visa.dependentVisaCount === null ? null : String(visa.dependentVisaCount)} />
        </dl>
      </Section>
    );
  }

  const expat = edit.draft.isExpatriate;
  const hasStoredNumber = visa.visaNumber !== null || visa.visaNumberLast4 !== null;
  const hasStoredPassport = visa.passportNumber !== null || visa.passportNumberLast4 !== null;
  return (
    <Section icon={<Stamp size={16} />} title={t(`${NS}.section_visa`)}>
      <div className={styles.grid}>
        <TextField edit={edit} field="passportNumber"
          hint={hasStoredPassport ? t(`${NS}.visa_number_keep_hint`, { last4: visa.passportNumberLast4 ?? "" }) : undefined} />
        <IsoField edit={edit} field="passportIssuingCountry" kind="region" />
        <DateField edit={edit} field="passportIssueDate" />
        <DateField edit={edit} field="passportExpiryDate" />
        <TextField edit={edit} field="visaType" required={expat} />
        <TextField edit={edit} field="visaNumber" required={expat && !hasStoredNumber}
          hint={hasStoredNumber ? t(`${NS}.visa_number_keep_hint`, { last4: visa.visaNumberLast4 ?? "" }) : undefined} />
        <IsoField edit={edit} field="visaIssuingCountry" kind="region" required={expat} />
        <FormField path="visa.visaEntryType" label={t(`${NS}.field_visaEntryType`)} error={edit.errors["visa.visaEntryType"]}>
          {(aria) => (
            <select {...aria} value={edit.draft.visaEntryType}
              onChange={(event) => edit.update("visaEntryType", event.target.value as EditApi["draft"]["visaEntryType"], "visa.visaEntryType")}>
              <option value="">{t(`${NS}.none_option`)}</option>
              {VISA_ENTRY_TYPES.map((entry) => <option key={entry} value={entry}>{t(`${NS}.entry_${entry}`)}</option>)}
            </select>
          )}
        </FormField>
        <DateField edit={edit} field="visaIssueDate" />
        <DateField edit={edit} field="visaExpiryDate" required={expat} />
        <TextField edit={edit} field="workPermitNumber" />
        <DateField edit={edit} field="workPermitExpiryDate" />
        <FormField path="visa.dependentVisaCount" label={t(`${NS}.field_dependentVisaCount`)} error={edit.errors["visa.dependentVisaCount"]}>
          {(aria) => <TextInput aria={aria} type="number" step="1" value={edit.draft.dependentVisaCount} onChange={(value) => edit.update("dependentVisaCount", value, "visa.dependentVisaCount")} />}
        </FormField>
      </div>
    </Section>
  );
}
