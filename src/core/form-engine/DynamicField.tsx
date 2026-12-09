"use client";

import { FilledField } from "@/components/Common/FilledField";
import type { FormFieldOption, FormFieldSpec } from "./types";
import type { DynamicValue } from "./dynamic-form-values";
import styles from "./DynamicFormEngine.module.css";

const INPUT_TYPE: Partial<Record<FormFieldSpec["type"], string>> = {
  email: "email", password: "password", number: "number", currency: "number", percentage: "number", date: "date", datetime: "datetime-local",
};

/** One schema field drawn with the app's field components; every FormFieldType keeps a dedicated control. */
export function DynamicField({ field, value, options, error, disabled, selectLabel, onChange }: {
  field: FormFieldSpec;
  value: DynamicValue;
  options: FormFieldOption[];
  error?: string;
  disabled: boolean;
  selectLabel: string;
  onChange: (value: DynamicValue) => void;
}) {
  const id = `dyn-field-${field.key}`;
  const hint = field.helperText;
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  if (field.type === "switch" || field.type === "checkbox") {
    return (
      <div className={styles.toggle} data-error={Boolean(error) || undefined}>
        <label htmlFor={id} className={styles.toggleLabel}>
          <input id={id} name={field.key} type="checkbox" role={field.type === "switch" ? "switch" : undefined} checked={value === true} disabled={disabled}
            aria-invalid={Boolean(error) || undefined} aria-describedby={error || hint ? `${id}-note` : undefined} onChange={(event) => onChange(event.target.checked)} />
          <span>{field.label}{field.required ? <span aria-hidden="true"> *</span> : null}</span>
        </label>
        {error || hint ? <p id={`${id}-note`} className={error ? styles.error : styles.helper} role={error ? "alert" : undefined}>{error || hint}</p> : null}
      </div>
    );
  }
  if (field.type === "multi-select") {
    const picked = Array.isArray(value) ? value : [];
    return (
      <fieldset className={styles.multi} aria-describedby={error || hint ? `${id}-note` : undefined} aria-invalid={Boolean(error) || undefined}>
        <legend className={styles.multiLegend}>{field.label}{field.required ? <span aria-hidden="true"> *</span> : null}</legend>
        <div className={styles.multiOptions}>
          {options.map((option) => {
            const key = String(option.value);
            return (
              <label key={key} className={styles.multiOption}>
                <input type="checkbox" name={field.key} value={key} checked={picked.includes(key)} disabled={disabled}
                  onChange={(event) => onChange(event.target.checked ? [...picked, key] : picked.filter((entry) => entry !== key))} />
                <span>{option.label}</span>
              </label>
            );
          })}
        </div>
        {error || hint ? <p id={`${id}-note`} className={error ? styles.error : styles.helper} role={error ? "alert" : undefined}>{error || hint}</p> : null}
      </fieldset>
    );
  }
  if (field.type === "select" || field.type === "searchable-select") {
    return (
      <FilledField as="select" id={id} name={field.key} label={field.label} required={field.required} error={error} hint={hint} disabled={disabled} value={text} onChange={(event) => onChange(event.target.value)}>
        <option value="">{selectLabel}</option>
        {options.map((option) => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}
      </FilledField>
    );
  }
  if (field.type === "textarea") {
    return <FilledField as="textarea" id={id} name={field.key} rows={3} label={field.label} required={field.required} error={error} hint={hint} disabled={disabled} value={text} onChange={(event) => onChange(event.target.value)} />;
  }
  if (field.type === "file") {
    const name = typeof File !== "undefined" && value instanceof File ? value.name : undefined;
    return (
      <FilledField id={id} name={field.key} type="file" accept={field.accept || ".pdf"} label={field.label} required={field.required} error={error} hint={name ?? hint} disabled={disabled}
        onChange={(event) => { const file = event.target.files?.[0]; if (file) onChange(file); }} />
    );
  }
  return (
    <FilledField id={id} name={field.key} type={INPUT_TYPE[field.type] ?? "text"} label={field.label} required={field.required} error={error} hint={hint} disabled={disabled}
      min={field.min} max={field.max} step={field.type === "currency" ? "0.01" : field.type === "percentage" ? "0.01" : undefined} pattern={field.pattern} value={text}
      inputMode={field.type === "number" || field.type === "currency" || field.type === "percentage" ? "decimal" : undefined} onChange={(event) => onChange(event.target.value)} />
  );
}
