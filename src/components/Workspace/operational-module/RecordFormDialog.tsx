"use client";

import { useId, useState, type FormEvent } from "react";
import { FilePlus2, FilePen } from "lucide-react";
import { valuesForFields } from "@/lib/ai/action-bus";
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, GridFull, InlineError, KitDialog, type FootStatusValue } from "@/components/ui/dialog-kit";
import { FormProgressAside, groupFieldsByKind, sectionDone, summarizeProgress } from "@/core/form-engine";
import { initialFormValues, updateDerivedFields, validateForm, type FormValues } from "@/lib/form-validation";
import { ApiError, buildPayload, NS, saveRecord, type LookupKind, type LookupState, type ModuleRecord, type OperationalModule, type ResolvedField, type Translate } from "./data";
import { useIdempotencyKey } from "./hooks";
import RecordField from "./RecordField";
import { progressItems } from "./record-form-summary";
import { userErrorMessage } from "@/lib/errors/user-message";

type Props = {
  module: OperationalModule;
  fields: ResolvedField[];
  lookups: Partial<Record<LookupKind, LookupState>>;
  /** null = create a new record; otherwise edit this record. */
  target: ModuleRecord | null;
  /** Values handed over by the assistant (NAVIGATE_AND_FILL); applied to a new record only. */
  prefill?: Record<string, unknown> | null;
  t: Translate;
  onClose: () => void;
  onSaved: (record: ModuleRecord) => void;
};

const WIDE_KINDS = new Set(["textarea", "file"]);
const SECTION_TITLE: Record<string, [string, string]> = {
  details: ["section_details", "Details"],
  schedule: ["section_schedule", "Dates and times"],
  attachments: ["section_attachments", "Attachments"],
  notes: ["section_notes", "Notes"],
};

function editValues(fields: ResolvedField[], record: ModuleRecord): FormValues {
  const attrs = record.attributes;
  return Object.fromEntries(fields.map((field) => [field.key, attrs[field.key] ?? attrs[field.label] ?? field.defaultValue ?? ""]));
}

/**
 * Create / edit a record on the dialog-kit "form" archetype: the fields in numbered sections (what, when,
 * attachments, notes) beside a live summary of what will be saved. Client validation mirrors the server's
 * registry-derived schema; the record appears in the list only after the server accepted it, and server field
 * errors land on the fields. One Idempotency-Key per payload, reused on retry.
 */
export default function RecordFormDialog({ module, fields, lookups, target, prefill, t, onClose, onSaved }: Props) {
  const [initial] = useState<FormValues>(() => (target ? editValues(fields, target) : { ...initialFormValues(fields), ...(prefill ? valuesForFields(fields, prefill) : {}) }));
  const [values, setValues] = useState<FormValues>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [pending, setPending] = useState(false);
  const { keyFor, reset } = useIdempotencyKey();
  const titleId = useId();
  const idPrefix = target ? "edit-record" : "record";
  const dirty = JSON.stringify(values) !== JSON.stringify(initial);
  const items = progressItems(fields, values, errors, lookups, t);
  const summary = summarizeProgress(items);
  const groups = groupFieldsByKind(fields.map((field) => ({ ...field, kind: field.type })));

  const close = () => {
    if (pending) return;
    if (dirty && !window.confirm(t(`${NS}.text_discard_changes`, "Discard the changes you made?"))) return;
    onClose();
  };

  const update = (key: string, value: unknown) => {
    setValues((current) => updateDerivedFields(fields, current, key, value));
    setErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const focusFirst = (fieldErrors: Record<string, string>) => {
    const first = fields.find((field) => fieldErrors[field.key]);
    if (first) document.getElementById(`${idPrefix}-${first.key}`)?.focus();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const clientErrors = validateForm(fields, values);
    setErrors(clientErrors);
    setFormError("");
    if (Object.keys(clientErrors).length) { focusFirst(clientErrors); return; }
    const payload = buildPayload(values);
    setPending(true);
    try {
      const saved = await saveRecord(module, target, payload, keyFor(payload), t(`${NS}.text_save_failed`, "The record could not be saved."));
      reset();
      onSaved(saved);
    } catch (error) {
      const apiError = error instanceof ApiError ? error : null;
      setFormError(userErrorMessage(error));
      if (apiError && Object.keys(apiError.fieldErrors).length) { setErrors(apiError.fieldErrors); focusFirst(apiError.fieldErrors); }
    } finally {
      setPending(false);
    }
  };

  const status: FootStatusValue = formError ? { tone: "failed", text: formError }
    : pending ? { tone: "loading", text: t(`${NS}.text_saving`, "Saving…") }
    : summary.missing.length > 0 ? { tone: "idle", text: t(`${NS}.text_foot_missing`, "{count, plural, one {# required field is} other {# required fields are}} still empty.", { count: summary.missing.length }) }
    : { tone: "ready", text: t(`${NS}.text_required_hint`, "Fields marked * are required. The server checks every field again before saving.") };

  return (
    <KitDialog archetype="form" open onClose={close} labelledBy={titleId} busy={pending}>
      <DialogFrame
        titleId={titleId}
        title={target ? t(`${NS}.text_edit_title`, "Edit {title}", { title: module.title }) : (module.actions[0] ?? module.title)}
        subtitle={target ? t(`${NS}.text_edit_record_eyebrow`, "Edit record") : t(`${NS}.text_new_record_eyebrow`, "New record")}
        icon={target ? FilePen : FilePlus2}
        onSubmit={submit}
        onClose={close}
        closeLabel={t(`${NS}.aria-label_close`, "Close")}
        closeDisabled={pending}
        status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={pending}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={pending}>
              {pending ? t(`${NS}.text_saving`, "Saving…") : target ? t(`${NS}.text_save_update`, "Save changes") : t(`${NS}.text_create_record`, "Create record")}
            </DialogButton>
          </>
        )}
      >
        <DialogBody asideLabel={t(`${NS}.text_summary_label`, "Record summary")} aside={<FormProgressAside items={items} />}>
            {formError ? <InlineError message={formError} /> : null}
            {groups.map((group, index) => {
              const [key, fallback] = SECTION_TITLE[group.id] ?? ["section_details", "Details"];
              const keys = new Set(group.fields.map((field) => field.key));
              return (
                <DialogSection key={group.id} id={`${idPrefix}-section-${group.id}`} step={index + 1} done={sectionDone(items.filter((item) => keys.has(item.key)))}
                  title={t(`${NS}.${key}`, fallback)} grow={group.id === "notes"}>
                  <DialogGrid columns={2}>
                    {group.fields.map((field) => {
                      const control = (
                        <RecordField key={field.key} field={field} id={`${idPrefix}-${field.key}`} value={values[field.key]} error={errors[field.key]}
                          lookup={field.lookup ? lookups[field.lookup] : undefined} t={t} onChange={(value) => update(field.key, value)} />
                      );
                      return WIDE_KINDS.has(field.type) ? <GridFull key={field.key}>{control}</GridFull> : control;
                    })}
                  </DialogGrid>
                </DialogSection>
              );
            })}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
