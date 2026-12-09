"use client";

import { Plus, Trash2 } from "lucide-react";
import type { Translate } from "../onboarding/api";
import { picklistOptions } from "../onboarding/picklistOptions";
import { emptyRow, type Row, type RowGroup } from "./fields";
import { WIZARD_NS } from "./FieldControl";
import { FilledField } from "@/components/Common/FilledField";
import styles from "../EmployeeCreationWizard.module.css";

/**
 * Repeating rows (dependants, nominees, education, work history). Each row is one line of the
 * section's field grid, so it reads as a table on wide screens and stacks on phones.
 */
export default function RowsEditor({ group, rows, errors, t, onChange }: {
  group: RowGroup;
  rows: Row[];
  errors: Record<string, string>;
  t: Translate;
  onChange: (rows: Row[]) => void;
}) {
  const update = (index: number, key: string, value: string | boolean) => {
    onChange(rows.map((row, i) => {
      if (i !== index) return key === "isHighest" && value === true ? { ...row, isHighest: false } : row;
      return { ...row, [key]: value };
    }));
  };
  const groupError = errors[group.id];

  return (
    <div className={styles.rowsBlock}>
      {rows.length === 0 ? (
        <p className={styles.rowsEmpty}>{t(`${WIZARD_NS}.rows_none`, "Nothing added yet.")}</p>
      ) : (
        <ol className={styles.rowList}>
          {rows.map((row, index) => (
            <li key={index} className={styles.rowItem}>
              <span className={styles.rowNum} aria-hidden="true">{index + 1}</span>
              <div className={styles.rowFields}>
                {group.fields.map((field) => {
                  const key = `${group.id}.${index}.${field.key}`;
                  const error = errors[key];
                  const label = `${t(`${WIZARD_NS}.${field.labelKey}`, field.fallback)} ${index + 1}`;
                  const id = `ecw-${key}`;
                  if (field.type === "bool") {
                    return (
                      <label key={field.key} htmlFor={id} className={`${styles.check} ${styles.rowCheck}`} title={error || undefined}>
                        <input type="checkbox" id={id} aria-label={label} aria-invalid={error ? true : undefined} checked={row[field.key] === true} onChange={(event) => update(index, field.key, event.target.checked)} />
                        <span>{t(`${WIZARD_NS}.${field.labelKey}`, field.fallback)}</span>
                      </label>
                    );
                  }
                  if (field.type === "select" && field.options) {
                    return (
                      <FilledField key={field.key} as="select" compact id={id} label={label} title={error || undefined} error={error} value={String(row[field.key] ?? "")} onChange={(event) => update(index, field.key, event.target.value)}>
                        <option value="">{t(`${WIZARD_NS}.choose`, "Choose…")}</option>
                        {picklistOptions(field.options, t).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </FilledField>
                    );
                  }
                  return (
                    <FilledField
                      key={field.key}
                      compact
                      id={id}
                      label={label}
                      title={error || undefined}
                      error={error}
                      type={field.type === "date" ? "date" : field.type === "number" ? "number" : "text"}
                      maxLength={field.maxLength}
                      value={String(row[field.key] ?? "")}
                      onChange={(event) => update(index, field.key, event.target.value)}
                    />
                  );
                })}
              </div>
              <button type="button" className={styles.iconBtn} onClick={() => onChange(rows.filter((_, i) => i !== index))} aria-label={t(`${WIZARD_NS}.row_remove`, "Remove row {n}", { n: index + 1 })}>
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ol>
      )}
      {groupError && <p className={styles.cellError} role="alert">{groupError}</p>}
      <button type="button" className={styles.addBtn} onClick={() => onChange([...rows, emptyRow(group)])} disabled={rows.length >= group.max}>
        <Plus size={16} aria-hidden="true" />{t(`${WIZARD_NS}.${group.addKey}`, group.addFallback)}
      </button>
    </div>
  );
}
