"use client";

import { useState } from "react";
import { Eye, EyeOff, Stamp } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { VISA_ENTRY_TYPES, type EmployeeMasterView } from "@/lib/employee-master/contract";
import styles from "../EmployeeMasterPanel.module.css";
import { ExpiryPill, FormField, NS, TextInput, useDateText, ViewItem } from "./fields";
import { IsoField, Section, useIsoText, type EditApi } from "./sections";

/** Visa number: full value only when the server returned it (employee.visa.read or employee.write), revealed on demand. */
function VisaNumberValue({ visa }: { visa: EmployeeMasterView["visa"] }) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const masked = t(`${NS}.visa_masked`, { last4: visa.visaNumberLast4 ?? "" });
  if (visa.visaNumber === null) {
    return <span className={styles.inlineValue}>{masked}<span className={styles.subtle}>{t(`${NS}.visa_hidden_hint`)}</span></span>;
  }
  const label = revealed ? t(`${NS}.hide_label`) : t(`${NS}.reveal_label`);
  return (
    <span className={styles.inlineValue}>
      <span aria-live="polite">{revealed ? visa.visaNumber : masked}</span>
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

type DateKey = "visaIssueDate" | "visaExpiryDate" | "workPermitExpiryDate";
type TextKey = "visaType" | "workPermitNumber" | "visaNumber";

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
const TEXT_MAX: Record<TextKey, number> = { visaType: 60, workPermitNumber: 60, visaNumber: 40 };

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
    return (
      <Section icon={<Stamp size={16} />} title={t(`${NS}.section_visa`)}>
        <dl className={styles.dl}>
          <ViewItem label={t(`${NS}.field_visaType`)} value={visa.visaType} />
          <ViewItem label={t(`${NS}.field_visaNumber`)} value={visa.visaNumber !== null || visa.visaNumberLast4 !== null ? <VisaNumberValue visa={visa} /> : null} />
          <ViewItem label={t(`${NS}.field_visaIssuingCountry`)} value={iso.country(visa.visaIssuingCountry)} />
          <ViewItem label={t(`${NS}.field_visaIssueDate`)} value={date(visa.visaIssueDate)} />
          <ViewItem label={t(`${NS}.field_visaExpiryDate`)} value={visa.visaExpiryDate ? <DateWithPill value={visa.visaExpiryDate} today={today} /> : null} />
          <ViewItem label={t(`${NS}.field_visaEntryType`)} value={entryLabel(visa.visaEntryType)} />
          <ViewItem label={t(`${NS}.field_workPermitNumber`)} value={visa.workPermitNumber} />
          <ViewItem label={t(`${NS}.field_workPermitExpiryDate`)} value={visa.workPermitExpiryDate ? <DateWithPill value={visa.workPermitExpiryDate} today={today} /> : null} />
        </dl>
      </Section>
    );
  }

  const expat = edit.draft.isExpatriate;
  const hasStoredNumber = visa.visaNumber !== null || visa.visaNumberLast4 !== null;
  return (
    <Section icon={<Stamp size={16} />} title={t(`${NS}.section_visa`)}>
      <div className={styles.grid}>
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
      </div>
    </Section>
  );
}
