"use client";

import { SlidersHorizontal } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import type { EmployeeMasterView } from "@/lib/employee-master/contract";
import styles from "../EmployeeMasterPanel.module.css";
import { FormField, NS, TextInput, useDateText, ViewItem } from "./fields";
import { Section } from "./sections";
import type { CustomDraftValue, FieldErrors, MasterDraft } from "./model";

type CustomField = EmployeeMasterView["customFields"][number];
export type CustomEditApi = { draft: MasterDraft; errors: FieldErrors; updateCustom: (key: string, value: CustomDraftValue) => void };

/** Custom field text values come from the tenant's definitions (label, options) — they are tenant data, not UI copy. */
function useCustomText() {
  const { t, locale } = useTranslation();
  const date = useDateText();
  return (field: CustomField) => {
    const { value } = field;
    if (value === null || value === "") return null;
    switch (field.type) {
      case "BOOLEAN": return value === true ? t(`${NS}.yes`) : t(`${NS}.no`);
      case "NUMBER": return typeof value === "number" ? new Intl.NumberFormat(locale).format(value) : String(value);
      case "DATE": return date(String(value));
      case "TEXT": case "SELECT": return String(value);
    }
  };
}

function CustomControl({ field, edit }: { field: CustomField; edit: CustomEditApi }) {
  const { t } = useTranslation();
  const path = `customFields.${field.key}`;
  const value = edit.draft.custom[field.key] ?? null;
  const asText = typeof value === "string" ? value : "";
  return (
    <FormField path={path} label={field.label} required={field.required} error={edit.errors[path]}>
      {(aria) => {
        switch (field.type) {
          case "BOOLEAN":
            return (
              <select {...aria} value={value === null ? "" : value ? "true" : "false"}
                onChange={(event) => edit.updateCustom(field.key, event.target.value === "" ? null : event.target.value === "true")}>
                <option value="">{t(`${NS}.none_option`)}</option>
                <option value="true">{t(`${NS}.yes`)}</option>
                <option value="false">{t(`${NS}.no`)}</option>
              </select>
            );
          case "SELECT":
            return (
              <select {...aria} value={asText} onChange={(event) => edit.updateCustom(field.key, event.target.value)}>
                <option value="">{t(`${NS}.none_option`)}</option>
                {asText && !field.options.includes(asText) && <option value={asText}>{asText}</option>}
                {field.options.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            );
          case "NUMBER":
            return <TextInput aria={aria} type="number" step="any" value={asText} onChange={(next) => edit.updateCustom(field.key, next)} />;
          case "DATE":
            return <TextInput aria={aria} type="date" value={asText} onChange={(next) => edit.updateCustom(field.key, next)} />;
          case "TEXT":
            return <TextInput aria={aria} value={asText} maxLength={2000} onChange={(next) => edit.updateCustom(field.key, next)} />;
        }
      }}
    </FormField>
  );
}

export function CustomFieldsSection({ view, edit }: { view: EmployeeMasterView; edit: CustomEditApi | null }) {
  const { t } = useTranslation();
  const text = useCustomText();
  const fields = [...view.customFields].sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <Section icon={<SlidersHorizontal size={16} />} title={t(`${NS}.section_custom`)}>
      {fields.length === 0 ? (
        <p className={styles.notice}>{t(`${NS}.custom_empty`)}</p>
      ) : edit ? (
        <div className={styles.grid}>{fields.map((field) => <CustomControl key={field.id} field={field} edit={edit} />)}</div>
      ) : (
        <dl className={styles.dl}>{fields.map((field) => <ViewItem key={field.id} label={field.label} value={text(field)} />)}</dl>
      )}
    </Section>
  );
}
