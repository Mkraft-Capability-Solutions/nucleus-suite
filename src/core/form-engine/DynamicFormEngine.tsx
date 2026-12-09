"use client";

import { useId, useState, type FormEvent } from "react";
import { ClipboardList } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, GridFull, InlineError, KitDialog, type FootStatusValue } from "@/components/ui/dialog-kit";
import { useT } from "@/hooks/useT";
import { getPicklistOptions } from "@/lib/picklist-catalog";
import type { FormFieldOption, FormSchemaSpec } from "./types";
import { DynamicField } from "./DynamicField";
import { FormProgressAside } from "./FormProgressAside";
import { sectionDone, summarizeProgress } from "./form-progress";
import { dynamicProgress, initialDynamicValues, optionsOf, submitValues, validateDynamic, type DynamicIssue, type DynamicValue, type DynamicValues } from "./dynamic-form-values";

export const DYNAMIC_FORM_NS = "core.formEngine.DynamicFormEngine";

interface DynamicFormEngineProps {
  open: boolean;
  schema: FormSchemaSpec;
  initialValues?: Record<string, unknown>;
  onClose: () => void;
  onSubmit: (values: Record<string, unknown>) => void | Promise<void>;
  isSubmitting?: boolean;
}

const picklist = (code: string): FormFieldOption[] => getPicklistOptions(code) as FormFieldOption[];

/**
 * Schema-driven record form on the dialog-kit "form" archetype: every schema section becomes a numbered step that
 * ticks when its required fields are filled, beside a live summary of completion and the values to be saved.
 * Client checks mirror the schema; the caller's `onSubmit` (the server) stays authoritative.
 */
export function DynamicFormEngine({ open, schema, initialValues, onClose, onSubmit, isSubmitting = false }: DynamicFormEngineProps) {
  return (
    <KitDialog archetype="form" open={open} onClose={onClose} labelledBy={`dyn-form-${schema.formId}`} busy={isSubmitting}>
      {open ? <DynamicFormBody schema={schema} initialValues={initialValues ?? {}} onClose={onClose} onSubmit={onSubmit} isSubmitting={isSubmitting} /> : null}
    </KitDialog>
  );
}

function DynamicFormBody({ schema, initialValues, onClose, onSubmit, isSubmitting }: Omit<DynamicFormEngineProps, "open" | "initialValues"> & { initialValues: Record<string, unknown>; isSubmitting: boolean }) {
  const { t } = useT();
  const formId = useId();
  const titleId = `dyn-form-${schema.formId}`;
  const [values, setValues] = useState<DynamicValues>(() => initialDynamicValues(schema, initialValues));
  const [issues, setIssues] = useState<Record<string, DynamicIssue>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = isSubmitting || pending;
  const issueText = (issue: DynamicIssue, label: string): string => {
    switch (issue) {
      case "required": return t(`${DYNAMIC_FORM_NS}.err_required`, "{field} is required.", { field: label });
      case "email": return t(`${DYNAMIC_FORM_NS}.err_email`, "Enter a valid email address.");
      case "date": return t(`${DYNAMIC_FORM_NS}.err_date`, "Enter a valid date.");
      case "number": return t(`${DYNAMIC_FORM_NS}.err_number`, "Enter a number.");
      case "min": return t(`${DYNAMIC_FORM_NS}.err_min`, "The value is below the allowed minimum.");
      case "max": return t(`${DYNAMIC_FORM_NS}.err_max`, "The value is above the allowed maximum.");
      case "pattern": return t(`${DYNAMIC_FORM_NS}.err_pattern`, "The value is not in the expected format.");
      default: { const never: never = issue; return never; }
    }
  };
  const fields = schema.sections.flatMap((section) => section.fields);
  const errors = Object.fromEntries(Object.entries(issues).map(([key, issue]) => [key, issueText(issue, fields.find((field) => field.key === key)?.label ?? key)]));
  const items = dynamicProgress(schema, values, errors, picklist, t(`${DYNAMIC_FORM_NS}.value_yes`, "Yes"));
  const summary = summarizeProgress(items);

  const change = (key: string, value: DynamicValue) => {
    setValues((current) => ({ ...current, [key]: value }));
    setIssues((current) => { if (!current[key]) return current; const next = { ...current }; delete next[key]; return next; });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = validateDynamic(schema, values);
    setIssues(found);
    const first = fields.find((field) => found[field.key]);
    if (first) { document.getElementById(`dyn-field-${first.key}`)?.focus(); return; }
    setSubmitError(null);
    setPending(true);
    try {
      await onSubmit(submitValues(schema, values));
      onClose();
    } catch (error) {
      setSubmitError(error instanceof Error && error.message ? error.message : t(`${DYNAMIC_FORM_NS}.err_submit`, "The form could not be submitted."));
    } finally {
      setPending(false);
    }
  };

  const status: FootStatusValue = submitError ? { tone: "failed", text: submitError }
    : busy ? { tone: "loading", text: t(`${DYNAMIC_FORM_NS}.saving`, "Saving…") }
    : summary.missing.length > 0 ? { tone: "idle", text: t(`${DYNAMIC_FORM_NS}.foot_missing`, "{count, plural, one {# required field is} other {# required fields are}} still empty.", { count: summary.missing.length }) }
    : { tone: "ready", text: t(`${DYNAMIC_FORM_NS}.foot_ready`, "Everything required is filled in; saving sends it for the server's checks.") };

  return (
    <DialogFrame
      titleId={titleId}
      title={schema.title}
      subtitle={schema.description}
      icon={ClipboardList}
      onSubmit={submit}
      onClose={onClose}
      closeLabel={t(`${DYNAMIC_FORM_NS}.close`, "Close")}
      closeDisabled={busy}
      status={status}
      actions={(
        <>
          <DialogButton onClick={onClose} disabled={busy}>{schema.cancelLabel || t(`${DYNAMIC_FORM_NS}.cancel`, "Cancel")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent="success" busy={busy}>{busy ? t(`${DYNAMIC_FORM_NS}.saving`, "Saving…") : schema.submitLabel || t(`${DYNAMIC_FORM_NS}.save`, "Save")}</DialogButton>
        </>
      )}
    >
      <DialogBody asideLabel={t(`${DYNAMIC_FORM_NS}.summary_label`, "Form summary")} aside={<FormProgressAside items={items} />}>
        {submitError ? <InlineError message={submitError} /> : null}
        {schema.sections.map((section, index) => {
          const keys = new Set(section.fields.map((field) => field.key));
          return (
            <DialogSection key={section.id} id={`${formId}-${section.id}`} step={index + 1} done={sectionDone(items.filter((item) => keys.has(item.key)))} title={section.title} description={section.description}>
              <DialogGrid columns={2}>
                {section.fields.map((field) => {
                  const control = <DynamicField key={field.key} field={field} value={values[field.key] ?? ""} options={optionsOf(field, picklist)} error={errors[field.key]} disabled={Boolean(field.disabled) || busy}
                    selectLabel={t(`${DYNAMIC_FORM_NS}.select`, "Select")} onChange={(value) => change(field.key, value)} />;
                  return (field.colSpan ?? 1) >= 2 || field.type === "textarea" || field.type === "multi-select" ? <GridFull key={field.key}>{control}</GridFull> : control;
                })}
              </DialogGrid>
            </DialogSection>
          );
        })}
      </DialogBody>
    </DialogFrame>
  );
}
