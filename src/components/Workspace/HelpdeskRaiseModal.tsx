"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { LifeBuoy } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, type DialogHue, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { failureMessage, fieldErrors, sendJson, useSubmitKey, useT } from "./engagement-client";
import { HELPDESK_NS as NS, PRIORITIES, TICKETS_PATH, optionLabel, priorityLabel, type Option, type Priority } from "./helpdesk-model";
import { DESCRIPTION_LIMIT, PRIORITY_TONE, RaiseSummary, SUBJECT_LIMIT, validateRaise, type RaiseDraft, type RaiseErrors } from "./HelpdeskRaiseParts";

/**
 * Raise-ticket dialog (kit "form"). Mirrors the server schema (category from PL_TICKET_CATEGORY, priority, subject 3-200,
 * description 5-4000); submits once per Idempotency-Key and closes only after the server accepts the ticket.
 * The summary previews the ticket and the response time the tenant's SLA promises for the chosen priority.
 */

export type RaisePrefill = Partial<RaiseDraft>;

/** Up to this many categories are shown as cards; more fall back to a select. */
const CATEGORY_CARD_LIMIT = 8;
const HUES: ReadonlyArray<DialogHue> = [1, 2, 3, 4, 5, 6, 7, 8];

export default function HelpdeskRaiseModal({ categories, slaHours, prefill, onClose, onCreated }: {
  categories: Option[];
  slaHours: Record<Priority, number> | null;
  prefill: RaisePrefill | null;
  onClose: () => void;
  onCreated: (reference: string) => void;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState<RaiseDraft>({ category: prefill?.category ?? "", priority: prefill?.priority ?? "medium", subject: prefill?.subject ?? "", description: prefill?.description ?? "" });
  const [errors, setErrors] = useState<RaiseErrors>({});
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const { keyFor, reset } = useSubmitKey();
  const firstField = useRef<HTMLSelectElement>(null);
  const dirty = draft.subject.trim() !== (prefill?.subject ?? "") || draft.description.trim() !== (prefill?.description ?? "");
  const asCards = categories.length > 0 && categories.length <= CATEGORY_CARD_LIMIT;
  const live = validateRaise(draft, t);

  useEffect(() => {
    if (asCards) document.getElementById("helpdesk-raise-category")?.focus();
    else firstField.current?.focus();
  }, [asCards]);

  const update = <K extends keyof RaiseDraft>(key: K, value: RaiseDraft[K]) => {
    const next = { ...draft, [key]: value };
    setDraft(next);
    setServerError(null);
    if (touched) setErrors(validateRaise(next, t));
  };

  const close = () => {
    if (busy) return;
    if (dirty && !window.confirm(t(`${NS}.text_discard_confirm`, "Discard this ticket? Your text will be lost."))) return;
    onClose();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    setErrors(live);
    const firstInvalid = (Object.keys(live) as Array<keyof RaiseDraft>)[0];
    if (firstInvalid) {
      document.getElementById(`helpdesk-raise-${firstInvalid}`)?.focus();
      return;
    }
    const payload = { category: draft.category, priority: draft.priority, subject: draft.subject.trim(), description: draft.description.trim() };
    setBusy(true);
    setServerError(null);
    const result = await sendJson<{ data: { reference?: string; id: string } }>("POST", TICKETS_PATH, payload, { idempotencyKey: keyFor(payload) });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.details) as RaiseErrors);
      setServerError(failureMessage(result, t, t(`${NS}.text_create_failed`, "The ticket could not be raised.")));
      return;
    }
    reset();
    onCreated(result.body.data.reference ?? result.body.data.id);
  };

  const priorityName = priorityLabel(draft.priority, t);
  const hours = slaHours?.[draft.priority] ?? null;
  const status: FootStatusValue = serverError
    ? { tone: "failed", text: serverError }
    : busy
      ? { tone: "loading", text: t(`${NS}.text_submitting`, "Submitting…") }
      : Object.keys(live).length > 0
        ? { tone: "idle", text: t(`${NS}.text_foot_idle`, "Choose a category and describe the issue to raise the ticket.") }
        : hours !== null
          ? { tone: "ready", text: t(`${NS}.text_foot_ready_sla`, "The ticket goes to the helpdesk as {priority} priority; a first response is due within {hours, plural, one {# hour} other {# hours}}.", { priority: priorityName, hours }) }
          : { tone: "ready", text: t(`${NS}.text_foot_ready`, "The ticket goes to the helpdesk as {priority} priority.", { priority: priorityName }) };

  return (
    <KitDialog archetype="form" open onClose={close} labelledBy="helpdesk-raise-title" busy={busy}>
      <DialogFrame
        titleId="helpdesk-raise-title"
        title={t(`${NS}.text_raise_title`, "Raise a support ticket")}
        subtitle={t(`${NS}.text_raise_subtitle`, "The helpdesk answers in the conversation on the ticket; you are notified of every reply.")}
        icon={LifeBuoy}
        hue={4}
        onClose={close}
        closeLabel={t(`${NS}.text_close`, "Close")}
        closeDisabled={busy}
        onSubmit={submit}
        status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy}>{busy ? t(`${NS}.text_submitting`, "Submitting…") : t(`${NS}.text_submit_ticket`, "Submit ticket")}</DialogButton>
          </>
        )}
      >
        <DialogBody
          asideLabel={t(`${NS}.text_summary_label`, "Ticket summary")}
          aside={<RaiseSummary draft={draft} categories={categories} hours={hours} errors={live} t={t} />}
          after={(
            <DialogSection id="helpdesk-raise-details-head" step={3} done={!live.subject && !live.description} grow title={t(`${NS}.text_details_heading`, "Details")}>
              <FilledField id="helpdesk-raise-subject" required label={t(`${NS}.text_subject`, "Subject")} value={draft.subject} maxLength={SUBJECT_LIMIT} onChange={(event) => update("subject", event.target.value)}
                hint={t(`${NS}.text_subject_placeholder`, "Brief summary of the request")} error={errors.subject} />
              <FilledField as="textarea" id="helpdesk-raise-description" required rows={5} label={t(`${NS}.text_description`, "Description")} value={draft.description} maxLength={DESCRIPTION_LIMIT}
                onChange={(event) => update("description", event.target.value)}
                hint={t(`${NS}.text_description_count`, "Describe the issue with any reference details · {count}/{max}", { count: draft.description.length, max: DESCRIPTION_LIMIT })} error={errors.description} />
            </DialogSection>
          )}
        >
          {serverError ? <InlineError message={serverError} /> : null}
          <DialogSection id="helpdesk-raise-category-head" step={1} done={Boolean(draft.category)} title={t(`${NS}.text_category`, "Category")}>
            {asCards ? (
              <ChoiceCards name="helpdesk-raise-category" firstId="helpdesk-raise-category" labelledBy="helpdesk-raise-category-head" invalid={Boolean(errors.category)}
                options={categories.map((option, index) => ({ value: option.value, label: optionLabel(categories, option.value, "category", t), hue: HUES[index % HUES.length] }))}
                value={draft.category} onChange={(value) => update("category", value)} />
            ) : (
              <DialogGrid columns={1}>
                <FilledField as="select" ref={firstField} id="helpdesk-raise-category" required label={t(`${NS}.text_category`, "Category")} value={draft.category} onChange={(event) => update("category", event.target.value)} error={errors.category}>
                  <option value="">{t(`${NS}.text_choose_category`, "Choose a category")}</option>
                  {categories.map((option) => <option key={option.value} value={option.value}>{optionLabel(categories, option.value, "category", t)}</option>)}
                </FilledField>
              </DialogGrid>
            )}
            {asCards && errors.category ? <InlineError message={errors.category} /> : null}
          </DialogSection>
          <DialogSection id="helpdesk-raise-priority-head" step={2} done title={t(`${NS}.text_priority`, "Priority")}>
            <ChoiceCards name="helpdesk-raise-priority" size="sm" firstId="helpdesk-raise-priority" labelledBy="helpdesk-raise-priority-head"
              options={PRIORITIES.map((priority) => ({
                value: priority,
                label: priorityLabel(priority, t),
                tone: PRIORITY_TONE[priority],
                description: slaHours ? t(`${NS}.text_priority_sla`, "First response within {hours, plural, one {# hour} other {# hours}}", { hours: slaHours[priority] }) : undefined,
              }))}
              value={draft.priority} onChange={(value) => update("priority", value)} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
