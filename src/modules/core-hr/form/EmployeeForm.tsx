"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { SALARY_CURRENCIES, currencyDigits, currencySymbol, formatMoney, toMinorUnits } from "@/lib/currencies";
import { useFieldArray, useForm, useWatch, type Control, type FieldErrors, type Resolver, type UseFormRegister } from "react-hook-form";
import { Check, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { validateFormFields } from "@/hooks/useFormValidation";
import { Alert, Button, ConfirmDialog, Drawer, ErrorState, IconButton, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { apiMessage, sendJson, useEmployee, type DirectoryRow } from "../data";
import { ALL_FORM_RULES, FORM_RULES, FORM_SECTIONS, emptyEmployeeValues, type FormField, type Repeater } from "./fields";
import { buildPersonPayload, suggestEmployeeCode, valuesFromRecord, type FormValues } from "./person-payload";
import { currentSection } from "./scroll-spy";
import { FilledField, FilledFieldFrame } from "@/components/Common/FilledField";
import styles from "./EmployeeForm.module.css";
import own from './EmployeeForm.module.css';

type Props = {
  open: boolean;
  mode: "create" | "edit";
  employeeId?: string | null;
  directory: DirectoryRow[];
  onClose: () => void;
  onSaved: (result: { id: string; name: string; mode: "create" | "edit" }) => void;
};

const NS = "modules.CoreHr.Form";
const DATE_LENGTH = 10;
const MARRIAGE_MIN_AGE_YEARS = 18;
const SCROLL_JUMP_MS = 900;
const SKELETON_ROWS = 8;
const SKELETON_COLUMNS = 2;
const MONEY_DEFAULT_CURRENCY = "INR";
const MONTHS_PER_YEAR = 12;
const SALARY_PLACEHOLDER = 150000;

type Translate = (namespace: string, key: string, params?: Record<string, string | number>) => string;

const today = () => new Date().toISOString().slice(0, DATE_LENGTH);
const optionKey = (fieldKey: string, option: string) => `opt_${fieldKey}_${option.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
const optionLabel = (t: Translate, field: FormField, option: string) => (field.localized ? t(NS, optionKey(field.key, option)) : option);

/** Cross-field rules the server also applies (person-profile.ts applyPersonProfileRules). */
export function crossFieldErrors(values: FormValues, t: Translate): Record<string, string> {
  const errors: Record<string, string> = {};
  if (String(values.maritalStatus ?? "").toLowerCase() === "married") {
    if (!values.marriageDate) errors.marriageDate = t(NS, "err_marriage_date_required");
    if (!String(values.spouseName ?? "").trim()) errors.spouseName = t(NS, "err_spouse_required");
  }
  if (values.dateOfBirth && values.marriageDate) {
    const earliest = new Date(`${values.dateOfBirth}T00:00:00Z`);
    earliest.setUTCFullYear(earliest.getUTCFullYear() + MARRIAGE_MIN_AGE_YEARS);
    if (String(values.marriageDate) < earliest.toISOString().slice(0, DATE_LENGTH)) errors.marriageDate = t(NS, "err_marriage_age", { years: MARRIAGE_MIN_AGE_YEARS });
  }
  if (values.isDifferentlyAbled === true) {
    if (!String(values.disabilityType ?? "").trim()) errors.disabilityType = t(NS, "err_disability_type");
    if (values.disabilityPercent === "" || values.disabilityPercent === undefined) errors.disabilityPercent = t(NS, "err_disability_percent");
  }
  if (values.dateOfBirth && String(values.dateOfBirth) > today()) errors.dateOfBirth = t(NS, "err_dob_future");
  const salary = String(values.basicSalary ?? "").trim();
  const currency = String(values.salaryCurrency ?? "");
  if (salary && !currency) errors.basicSalary = t(NS, "err_salary_currency");
  else if (salary && toMinorUnits(salary, currency) === null) {
    const digits = currencyDigits(currency);
    errors.basicSalary = digits === 0 ? t(NS, "err_salary_whole", { currency }) : t(NS, "err_salary_decimals", { currency, digits });
  }
  return errors;
}

function makeResolver(existingCodes: Set<string>, mode: "create" | "edit", t: Translate): Resolver<FormValues> {
  return async (values) => {
    const found: Record<string, string> = { ...validateFormFields(values, ALL_FORM_RULES), ...crossFieldErrors(values, t) };
    const code = String(values.employeeCode ?? "").trim().toLowerCase();
    if (mode === "create" && code && existingCodes.has(code)) found.employeeCode = t(NS, "err_code_in_use", { code: String(values.employeeCode) });
    if (Object.keys(found).length === 0) return { values, errors: {} };
    return { values: {}, errors: Object.fromEntries(Object.entries(found).map(([key, message]) => [key, { type: "validate", message }])) as FieldErrors<FormValues> };
  };
}

export default function EmployeeForm({ open, mode, employeeId, directory, onClose, onSaved }: Props) {
  const { t } = useTranslation();
  const existingCodes = useMemo(() => new Set(directory.map((row) => row.employee_code.toLowerCase())), [directory]);
  const base = useMemo(() => emptyEmployeeValues(today()), []);
  const record = useEmployee(mode === "edit" && open ? employeeId ?? null : null);
  const resolver = useMemo(() => makeResolver(existingCodes, mode, t), [existingCodes, mode, t]);
  const { register, handleSubmit, control, reset, formState } = useForm<FormValues>({ defaultValues: base, resolver, mode: "onTouched", reValidateMode: "onChange" });
  const { errors, isDirty, isSubmitting, submitCount } = formState;
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [activeSection, setActiveSection] = useState(FORM_SECTIONS[0]!.id);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  /** The scrolling form body, as state: the drawer mounts its content after opening. */
  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const indexRef = useRef<HTMLOListElement>(null);
  /** While a jump from the index scrolls smoothly, the clicked section stays current. */
  const jumpingUntil = useRef(0);
  const values = useWatch({ control }) as FormValues;

  // Fill the form when it opens: a suggested code for a new record, the stored profile for an edit.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open) { loadedFor.current = null; return; }
    if (mode === "create" && loadedFor.current !== "create") {
      loadedFor.current = "create";
      reset({ ...base, employeeCode: suggestEmployeeCode(directory.map((row) => row.employee_code)) });
    }
    if (mode === "edit" && record.data && loadedFor.current !== record.data.id) {
      loadedFor.current = record.data.id;
      const row = directory.find((item) => item.id === record.data!.id);
      const managerId = row?.manager_code ? directory.find((item) => item.employee_code === row.manager_code)?.id ?? "" : "";
      reset({ ...valuesFromRecord(record.data, base), manager: managerId });
    }
  }, [open, mode, record.data, base, directory, reset]);

  const managers = useMemo(
    () => directory.filter((row) => row.id !== employeeId && row.status !== "separated").sort((a, b) => a.first_name.localeCompare(b.first_name)),
    [directory, employeeId],
  );

  const sectionErrors = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const section of FORM_SECTIONS) {
      const keys = new Set([...(FORM_RULES[section.id] ?? []).map((rule) => rule.key), ...section.fields.map((field) => field.key)]);
      counts[section.id] = [...keys].filter((key) => errors[key]).length;
    }
    return counts;
  }, [errors]);
  const errorCount = Object.values(sectionErrors).reduce((sum, count) => sum + count, 0);

  function requestClose() {
    if (isDirty && !isSubmitting) setConfirmDiscard(true);
    else onClose();
  }

  function jumpTo(sectionId: string) {
    setActiveSection(sectionId);
    jumpingUntil.current = Date.now() + SCROLL_JUMP_MS;
    bodyRef.current?.querySelector(`#section-${sectionId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function save(formValues: FormValues) {
    setSaveError(null);
    const managerRow = directory.find((row) => row.id === formValues.manager);
    const payload = buildPersonPayload(formValues, managerRow ? { id: managerRow.id, name: `${managerRow.first_name} ${managerRow.last_name}`.trim() } : null);
    try {
      const result = mode === "edit" && employeeId
        ? await sendJson<{ data: { id: string } }>(`/api/v1/people/${encodeURIComponent(employeeId)}`, "PATCH", payload)
        : await sendJson<{ data: { id: string } }>("/api/v1/people", "POST", payload, true);
      reset(formValues);
      onSaved({ id: result.data.id, name: `${formValues.firstName} ${formValues.lastName}`.trim(), mode });
    } catch (error) {
      setSaveError(apiMessage(t, error, "save"));
      bodyRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  // Validation failures are shown inline; react-hook-form focuses the first invalid field.
  const submit = () => handleSubmit(save)();

  const title = t(NS, mode === "edit" ? "title_edit" : "title_add");
  const loading = mode === "edit" && (record.isLoading || (!record.data && !record.error));

  // Scroll spy: the index follows the section being read as the form scrolls.
  useEffect(() => {
    const body = bodyEl;
    if (!body) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (Date.now() < jumpingUntil.current) return;
      const offsets = FORM_SECTIONS.map((section) => ({ id: section.id, top: body.querySelector<HTMLElement>(`#section-${section.id}`)?.offsetTop ?? 0 }));
      const next = currentSection(offsets, body);
      if (next) setActiveSection((current) => (current === next ? current : next));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    const onScrollEnd = () => { jumpingUntil.current = 0; onScroll(); };
    body.addEventListener("scroll", onScroll, { passive: true });
    body.addEventListener("scrollend", onScrollEnd);
    return () => {
      body.removeEventListener("scroll", onScroll);
      body.removeEventListener("scrollend", onScrollEnd);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [bodyEl]);

  // Keep the current section visible in the index when the index itself scrolls (short screens).
  useEffect(() => {
    indexRef.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [activeSection]);
  const activeIndex = FORM_SECTIONS.findIndex((section) => section.id === activeSection);

  return (
    <>
      <Drawer
        open={open}
        onOpenChange={(next) => { if (!next) requestClose(); }}
        title={title}
        description={t(NS, mode === "edit" ? "description_edit" : "description_add")}
        footer={
          <>
            {errorCount > 0 && submitCount > 0 && <span className={styles.footerNote} role="status">{t(NS, "needs_attention", { count: errorCount })}</span>}
            <Button onClick={requestClose}>{t(NS, "cancel")}</Button>
            <Button intent="success" variant="primary" loading={isSubmitting} onClick={() => void submit()} disabled={loading}>{t(NS, mode === "edit" ? "save_changes" : "add_employee")}</Button>
          </>
        }
      >
        {loading ? <SkeletonRows rows={SKELETON_ROWS} columns={SKELETON_COLUMNS} /> : record.error ? (
          <div className={own.dynPadding} ><ErrorState message={apiMessage(t, record.error)} onRetry={() => void record.mutate()} /></div>
        ) : (
          <form className={styles.layout} onSubmit={(event) => { event.preventDefault(); void submit(); }} noValidate>
            <nav className={styles.index} aria-label={t(NS, "sections_aria")}>
              <FilledField as="select" compact id="employee-form-section" className={styles.indexSelect} label={t(NS, "section")} value={activeSection} onChange={(event) => jumpTo(event.target.value)}>
                {FORM_SECTIONS.map((section) => <option key={section.id} value={section.id}>{t(NS, `section_${section.id}_title`)}{sectionErrors[section.id] ? ` (${t(NS, "to_fix", { count: sectionErrors[section.id]! })})` : ""}</option>)}
              </FilledField>
              <ol className={styles.indexList} ref={indexRef}>
                {FORM_SECTIONS.map((section, position) => (
                  <li key={section.id} className={cx(styles.indexStep, position < activeIndex && styles.indexPassed)}>
                    <button type="button" className={styles.indexItem} aria-current={activeSection === section.id ? "true" : undefined} onClick={() => jumpTo(section.id)}>
                      <span className={styles.indexMarker} aria-hidden="true">{position < activeIndex ? <Check /> : null}</span>
                      <span className={styles.indexLabel}>{t(NS, `section_${section.id}_title`)}</span>
                      {sectionErrors[section.id] ? <span className={styles.indexErrors} aria-label={t(NS, "fields_to_fix", { count: sectionErrors[section.id]! })}>{sectionErrors[section.id]}</span> : null}
                    </button>
                  </li>
                ))}
              </ol>
            </nav>
            <div className={styles.body} ref={(element) => { bodyRef.current = element; setBodyEl(element); }}>
              {saveError && <Alert tone="danger">{saveError}</Alert>}
              {errorCount > 0 && submitCount > 0 && <Alert tone="warning">{t(NS, "fix_highlighted", { count: errorCount })}</Alert>}
              {FORM_SECTIONS.map((section) => (
                <fieldset key={section.id} id={`section-${section.id}`} className={styles.section}>
                  <legend className={styles.sectionTitle}>{t(NS, `section_${section.id}_title`)}</legend>
                  <p className={styles.sectionDescription}>{t(NS, `section_${section.id}_desc`)}</p>
                  {section.fields.length > 0 && (
                    <div className={styles.grid}>
                      {section.fields.filter((field) => !field.showIf || field.showIf(values)).map((field) => (
                        <FormInput key={field.key} field={field} register={register} error={errors[field.key]?.message as string | undefined} required={field.required} disabled={mode === "edit" && field.lockedOnEdit} managers={managers} values={values} />
                      ))}
                    </div>
                  )}
                  {section.repeaters?.map((repeater) => <RepeaterGroup key={repeater.key} repeater={repeater} control={control} register={register} />)}
                </fieldset>
              ))}
            </div>
          </form>
        )}
      </Drawer>
      <ConfirmDialog
        open={confirmDiscard}
        title={t(NS, "discard_title")}
        confirmLabel={t(NS, "discard_confirm")}
        cancelLabel={t(NS, "keep_editing")}
        tone="danger"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => { setConfirmDiscard(false); reset(base); onClose(); }}
      >
        {t(NS, "discard_body")}
      </ConfirmDialog>
    </>
  );
}

function FormInput({ field, register, error, required, disabled, managers, values }: {
  field: FormField; register: UseFormRegister<FormValues>; error?: string; required?: boolean; disabled?: boolean; managers: DirectoryRow[]; values: FormValues;
}) {
  const { t } = useTranslation();
  const label = t(NS, `field_${field.key}`);
  const hintText = field.hint ? t(NS, `hint_${field.key}`) : undefined;
  const placeholderText = field.placeholder ? t(NS, `ph_${field.key}`) : undefined;
  const id = `employee-${field.key}`;
  const describedBy = error ? `${id}-error` : hintText ? `${id}-hint` : undefined;
  const common = { id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy, "aria-required": required || undefined, disabled, ...register(field.key) };
  if (field.type === "money" && field.currencyKey) {
    // One control: the currency the salary is paid in, and the amount in that currency.
    const currency = String(values[field.currencyKey] ?? MONEY_DEFAULT_CURRENCY);
    const amount = String(values[field.key] ?? "").trim();
    const minor = amount ? toMinorUnits(amount, currency) : null;
    const digits = currencyDigits(currency);
    const masked = Boolean(values.salaryMasked);
    const preview = minor !== null ? t(NS, "salary_preview", { monthly: formatMoney(minor, currency), yearly: formatMoney(minor * MONTHS_PER_YEAR, currency) }) : null;
    return (
      <div className={cx(styles.cell, field.wide && styles.wide)}>
        <div className={styles.money}>
          <FilledField as="select" id={`${id}-currency`} label={t(NS, "salary_currency")} className={styles.moneyCurrency} disabled={disabled} {...register(field.currencyKey)}>
            {SALARY_CURRENCIES.map((option) => <option key={option.code} value={option.code}>{option.code} · {option.name}</option>)}
          </FilledField>
          <FilledFieldFrame id={id} label={label} required={required} className={styles.moneyAmount} error={error}
            hint={error ? undefined : preview ?? (masked ? t(NS, "salary_masked_hint") : hintText)}
            endAdornment={<span className={styles.moneySymbol} aria-hidden="true">{currencySymbol(currency)}</span>}>
            {(control) => (
              <input {...control} disabled={disabled} {...register(field.key)} type="text" inputMode={digits === 0 ? "numeric" : "decimal"} autoComplete="off"
                placeholder={masked ? t(NS, "salary_hidden") : new Intl.NumberFormat("en", { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(SALARY_PLACEHOLDER)} />
            )}
          </FilledFieldFrame>
        </div>
      </div>
    );
  }
  if (field.type === "checkbox") {
    return (
      <div className={cx(styles.cell, styles.checkboxCell)}>
        <label className={ui.checkbox} htmlFor={id}><input type="checkbox" {...common} />{label}</label>
        {error && <span className={ui.error}>{error}</span>}
      </div>
    );
  }
  const filled = { id, label, required, error, disabled, hint: hintText ?? placeholderText, className: cx(styles.cell, field.wide && styles.wide), ...register(field.key) };
  if (field.type === "select") {
    return <FilledField as="select" {...filled}><option value="">{t(NS, "select")}</option>{(field.options ?? []).map((option) => <option key={option} value={option}>{optionLabel(t, field, option)}</option>)}</FilledField>;
  }
  if (field.type === "manager") {
    return (
      <FilledField as="select" {...filled}>
        <option value="">{t(NS, "select_manager")}</option>
        {managers.map((row) => <option key={row.id} value={row.id}>{`${row.first_name} ${row.last_name}`.trim()} · {row.employee_code}{row.designation ? ` · ${row.designation}` : ""}</option>)}
      </FilledField>
    );
  }
  if (field.type === "textarea") {
    return <FilledField as="textarea" {...filled} />;
  }
  const type = field.type === "number" ? "text" : field.type ?? "text";
  return <FilledField {...filled} type={type} inputMode={field.type === "number" ? "numeric" : field.inputMode} autoComplete={field.autoComplete ?? "off"} />;
}

function RepeaterGroup({ repeater, control, register }: { repeater: Repeater; control: Control<FormValues>; register: UseFormRegister<FormValues> }) {
  const { t } = useTranslation();
  const { fields, append, remove } = useFieldArray({ control, name: repeater.key as never });
  return (
    <div className={styles.repeater}>
      <div className={styles.repeaterHeader}>
        <h4 className={styles.repeaterTitle}>{t(NS, `repeater_${repeater.key}`)}</h4>
        <Button size="sm" icon={Plus} onClick={() => append(repeater.empty as never)}>{t(NS, `repeater_add_${repeater.key}`)}</Button>
      </div>
      {fields.length === 0 && <p className={styles.repeaterEmpty}>{t(NS, "none_added")}</p>}
      {fields.map((item, index) => (
        <div key={item.id} className={styles.repeaterRow}>
          <div className={styles.grid}>
            {repeater.fields.map((field) => {
              const id = `employee-${repeater.key}-${index}-${field.key}`;
              const name = `${repeater.key}.${index}.${field.key}`;
              if (field.type === "checkbox") {
                return <div key={field.key} className={cx(styles.cell, styles.checkboxCell)}><label className={ui.checkbox} htmlFor={id}><input id={id} type="checkbox" {...register(name)} />{t(NS, `field_${field.key}`)}</label></div>;
              }
              return (
                field.type === "select"
                  ? <FilledField key={field.key} as="select" id={id} className={cx(styles.cell, field.wide && styles.wide)} label={t(NS, `field_${field.key}`)} {...register(name)}><option value="">{t(NS, "select")}</option>{(field.options ?? []).map((option) => <option key={option} value={option}>{optionLabel(t, field, option)}</option>)}</FilledField>
                  : <FilledField key={field.key} id={id} className={cx(styles.cell, field.wide && styles.wide)} label={t(NS, `field_${field.key}`)} type={field.type === "date" ? "date" : "text"} inputMode={field.type === "number" ? "numeric" : field.inputMode} {...register(name)} />
              );
            })}
          </div>
          <IconButton label={t(NS, "remove_row", { name: t(NS, `repeater_${repeater.key}`), index: index + 1 })} icon={Trash2} onClick={() => remove(index)} />
        </div>
      ))}
    </div>
  );
}
