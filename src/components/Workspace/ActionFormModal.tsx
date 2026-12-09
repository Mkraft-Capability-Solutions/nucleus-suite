"use client";

import { useId, useState, type FormEvent } from "react";
import { ClipboardPen } from "lucide-react";
import { useHRMS } from "@/context/HRMSContext";
import { useT } from "@/hooks/useT";
import { newIdempotencyKey, sendJson } from "@/lib/api-mutation";
import { ACTION_NS, initialValues, resolveAction, validateAction, type ActionContext, type ActionField, type ActionFiles, type ActionValues, type AvailableAction, type Label } from "@/lib/action-registry";
import { usePhotoEditor } from "@/components/PhotoEditor/usePhotoEditor";
import { PHOTO_EDITOR_NS } from "@/components/PhotoEditor/PhotoEditor";
import { selectData, useApiResource } from "@/hooks/useApiResource";
import type { OwnProfile } from "@/hooks/useOwnProfile";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, GridFull, InlineError, PersonChip, type FootStatusValue } from "@/components/ui/dialog-kit";
import { FormProgressAside, groupFieldsByKind, sectionDone, summarizeProgress } from "@/core/form-engine";
import { ActionFieldControl, ActionFieldFrame, ActionFormShell, actionProgressItems } from "./ActionFormParts";
import styles from "./ActionFormModal.module.css";

/**
 * Workspace action form on the dialog-kit "form" archetype. Definitions come from the typed registry
 * (src/lib/action-registry.ts) and are shown as numbered sections (details, dates, attachments, notes) beside a
 * live summary of the required fields and the values that will be saved. An available action submits directly to
 * its real route with one Idempotency-Key per logical submit (reused on retry), closes only after the server
 * accepts, and shows the server's message and field errors otherwise. Unavailable actions render their fields
 * disabled with the reason. `onComplete` is accepted for caller compatibility but not used.
 */
type Request = { action: string; context?: ActionContext } | null;
type Props = { request: Request; onClose: () => void; onComplete?: unknown };

const SECTION_TITLE: Record<string, Label> = {
  details: ["section_details", "Details"],
  schedule: ["section_schedule", "Dates and times"],
  attachments: ["section_attachments", "Attachments"],
  notes: ["section_notes", "Notes"],
};

export default function ActionFormModal({ request, onClose }: Props) {
  if (!request) return null;
  const resolved = resolveAction(request.action, request.context ?? {});
  if (resolved.status === "unknown") return null;
  return <ActionFormContent key={JSON.stringify(request)} request={request} resolved={resolved} onClose={onClose} />;
}

function ActionFormContent({ request, resolved, onClose }: { request: NonNullable<Request>; resolved: Exclude<ReturnType<typeof resolveAction>, { status: "unknown" }>; onClose: () => void }) {
  const { t, locale } = useT();
  const { showToast } = useHRMS();
  const L = (label: Label) => t(`${ACTION_NS}.${label[0]}`, label[1]);
  const titleId = useId();
  const context = request.context ?? {};
  const definition = resolved.definition;
  const available = resolved.status === "available" ? (definition as AvailableAction) : null;
  const [values, setValues] = useState<ActionValues>(() => initialValues(definition.fields, context));
  const [files, setFiles] = useState<ActionFiles>({});
  const [refLabels, setRefLabels] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitKey, setSubmitKey] = useState<string | null>(null);
  const photoEditor = usePhotoEditor();
  const isPhoto = request.action === "photo";
  const { state: profileState } = useApiResource<OwnProfile>(isPhoto ? "/api/v1/operations/profile" : null, selectData);
  const ownName = isPhoto && profileState.status === "ready" ? profileState.data.name ?? profileState.data.email ?? "" : "";
  const items = actionProgressItems(definition.fields, values, files, refLabels, errors, L, Boolean(available));
  const summary = summarizeProgress(items);
  const groups = groupFieldsByKind(definition.fields);

  const update = (key: string, value: string, label?: string) => {
    setValues((current) => ({ ...current, [key]: value }));
    if (label !== undefined) setRefLabels((current) => ({ ...current, [key]: label }));
    setErrors((current) => { const next = { ...current }; delete next[key]; return next; });
    setSubmitKey(null); // edited payload = new logical submit
  };
  /** Images open in the shared editor first; the edited file replaces the original for submit. */
  const chooseFile = async (field: ActionField, picked: File | undefined, input?: HTMLInputElement) => {
    const file = picked ? await photoEditor.editIfImage(picked, { kind: isPhoto ? "avatar" : "photo", accept: field.accept, maxBytes: field.maxBytes, name: isPhoto ? ownName || undefined : undefined }) : undefined;
    if (input && picked && !file) input.value = "";
    setFiles((current) => ({ ...current, [field.key]: file ?? undefined }));
    update(field.key, file?.name ?? "");
  };
  const createInitials = async (field: ActionField) => {
    const file = await photoEditor.edit({ file: null, kind: "avatar", accept: field.accept, maxBytes: field.maxBytes, name: ownName });
    if (!file) return;
    setFiles((current) => ({ ...current, [field.key]: file }));
    update(field.key, file.name);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!available || busy) return;
    const invalid = Object.fromEntries(Object.entries(validateAction(available, values, files)).map(([key, label]) => [key, L(label)]));
    setErrors(invalid);
    const first = definition.fields.find((field) => invalid[field.key]);
    if (first) {
      document.getElementById(`action-field-${first.key}`)?.focus();
      return;
    }
    setBusy(true);
    setSubmitError("");
    const key = submitKey ?? newIdempotencyKey();
    setSubmitKey(key);
    let body: unknown;
    try {
      body = await available.body(values, files, context);
    } catch {
      setBusy(false);
      setSubmitError(t(`${ACTION_NS}.text_file_unreadable`, "The selected file could not be read."));
      return;
    }
    const result = await sendJson(available.endpoint(context, values), { method: available.method, body, idempotencyKey: key, ifMatch: available.ifMatch?.(context) });
    setBusy(false);
    const title = L(definition.title);
    if (!result.ok) {
      if (result.status !== null) setSubmitKey(null);
      const message = result.message || t(`${ACTION_NS}.text_save_failed`, "This could not be saved. Check the details and try again.");
      setSubmitError(message);
      const mapped = Object.fromEntries(result.details.filter((d) => definition.fields.some((field) => field.key === d.field)).map((d) => [d.field, d.issue]));
      if (Object.keys(mapped).length) setErrors(mapped);
      showToast(title, message, "error");
      return;
    }
    const data = (result.data ?? {}) as Record<string, unknown>;
    window.dispatchEvent(new CustomEvent("nucleus:action-completed", { detail: { action: request.action, title, context, result: data, recordedAt: new Date().toISOString() } }));
    if (available.after === "photo" && typeof data.photoUrl === "string") window.dispatchEvent(new CustomEvent("nucleus:profile-updated", { detail: { photoUrl: data.photoUrl } }));
    if (available.after === "profile") window.dispatchEvent(new CustomEvent("nucleus:profile-updated", { detail: data }));
    showToast(title, t(`${ACTION_NS}.text_saved`, "Saved."), "success");
    onClose();
  };

  const status: FootStatusValue = submitError ? { tone: "failed", text: submitError }
    : resolved.status === "unavailable" ? { tone: "block", text: L(resolved.reason) }
    : busy ? { tone: "loading", text: t(`${ACTION_NS}.text_saving`, "Saving…") }
    : summary.missing.length > 0 ? { tone: "idle", text: t(`${ACTION_NS}.text_foot_missing`, "Complete {count, plural, one {# required field} other {# required fields}} to {action}.", { count: summary.missing.length, action: L(definition.submit) }) }
    : { tone: "ready", text: t(`${ACTION_NS}.content_text_6`, "Saved to your workspace with an audit record.") };

  return (
    <ActionFormShell open busy={busy} editorOpen={photoEditor.open} labelledBy={titleId} onClose={onClose}>
      <DialogFrame
        titleId={titleId}
        title={L(definition.title)}
        subtitle={t(`${ACTION_NS}.content_text_2`, "Workspace action")}
        icon={ClipboardPen}
        headerExtra={isPhoto ? <PersonChip label={t(`${ACTION_NS}.text_person`, "Employee")} name={ownName || null} locale={locale} loading={profileState.status === "loading"} loadingText={t(`${ACTION_NS}.text_options_loading`, "Loading options…")} /> : undefined}
        onSubmit={submit}
        onClose={onClose}
        closeLabel={t(`${ACTION_NS}.content_aria-label_3`, "Close")}
        closeDisabled={busy}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${ACTION_NS}.content_text_7`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy} disabled={!available}>{busy ? t(`${ACTION_NS}.text_saving`, "Saving…") : L(definition.submit)}</DialogButton>
          </>
        )}
      >
        <DialogBody asideLabel={t(`${ACTION_NS}.text_summary_label`, "Action summary")} aside={<FormProgressAside items={items} />}>
          {resolved.status === "unavailable" ? <Callout tone="warn">{L(resolved.reason)}</Callout> : null}
          {submitError ? <InlineError message={submitError} /> : null}
          {groups.map((group, index) => {
            const keys = new Set(group.fields.map((field) => field.key));
            return (
              <DialogSection key={group.id} id={`${titleId}-${group.id}`} step={index + 1} done={sectionDone(items.filter((item) => keys.has(item.key)))} title={L(SECTION_TITLE[group.id] ?? SECTION_TITLE.details ?? ["section_details", "Details"])} grow={group.id === "notes"}>
                <DialogGrid columns={2}>
                  {group.fields.map((field) => {
                    const disabled = !available || Boolean(field.unsupported) || Boolean(field.readOnly) || busy;
                    const cell = (
                      <div key={field.key}>
                        <ActionFieldFrame field={field} label={L(field.label)} required={Boolean(field.required) && !field.unsupported && Boolean(available)} error={errors[field.key]} hint={field.unsupported ? L(field.unsupported) : undefined}>
                          {(control) => (
                            <ActionFieldControl field={field} control={control} disabled={disabled} value={values[field.key] ?? ""} selectLabel={t(`${ACTION_NS}.content_text_5`, "Select")} optionLabel={L}
                              onValue={(value, label) => update(field.key, value, label)} onFile={(file, input) => void chooseFile(field, file, input)} />
                          )}
                        </ActionFieldFrame>
                        {field.kind === "file" && (files[field.key] || (isPhoto && ownName && !disabled)) ? (
                          <div className={styles.fileExtras}>
                            {files[field.key] ? <small className={styles.fieldNote}>{t(`${PHOTO_EDITOR_NS}.chosen_file`, "Ready to save: {name}", { name: files[field.key]?.name ?? "" })}</small> : null}
                            {isPhoto && ownName && !disabled ? <button type="button" className={styles.initials} onClick={() => void createInitials(field)}>{t(`${PHOTO_EDITOR_NS}.create_initials`, "Create initials avatar")}</button> : null}
                          </div>
                        ) : null}
                      </div>
                    );
                    return field.kind === "textarea" || field.kind === "file" ? <GridFull key={field.key}>{cell}</GridFull> : cell;
                  })}
                </DialogGrid>
              </DialogSection>
            );
          })}
        </DialogBody>
      </DialogFrame>
      {photoEditor.editor}
    </ActionFormShell>
  );
}
