"use client";

import { useState, type FormEvent } from "react";
import { ClipboardList, MessageSquareText, XCircle } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  Callout, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, PersonChip, type Fact, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import popup from "./AttendancePopups.module.css";
import { useAttendanceText, type Tr } from "./useAttendanceText";

const REMARKS_MAX = 300;

export type DecisionPerson = { name: string | null; meta?: ReadonlyArray<string | null | undefined> };

/**
 * Review panel for rejecting one attendance request (gate pass, regularization): who and what is being decided, the
 * remarks a rejection must carry, and what the rejection does. Calls `onConfirm`; the panel stays open with the
 * server's message when the call fails and closes only after the server accepted the decision.
 */
export default function DecisionDialog({ open, title, subject, minLength, onConfirm, onClose, person, facts, consequence }: {
  /** Kept for existing callers; the dialog resolves its own text. */
  tr?: Tr;
  open: boolean;
  title: string;
  /** One-line description of the request (header subtitle). */
  subject?: string;
  minLength: number;
  onConfirm: (remarks: string) => Promise<string | null>;
  onClose: () => void;
  /** The requester, shown as a person chip. */
  person?: DecisionPerson;
  /** The request's details as label → value rows (real values only). */
  facts?: ReadonlyArray<Fact>;
  /** What a rejection does for this kind of request. */
  consequence?: string;
}) {
  const { tr, locale } = useAttendanceText();
  const [remarks, setRemarks] = useState("");
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const length = remarks.trim().length;
  const tooShort = length < minLength;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (tooShort) {
      document.getElementById("attendance-decision-remarks")?.focus();
      return;
    }
    if (busy) return;
    setBusy(true);
    setError(null);
    const failure = await onConfirm(remarks.trim());
    setBusy(false);
    if (failure) { setError(failure); return; }
    setRemarks("");
    setTouched(false);
    onClose();
  };

  const status: FootStatusValue = error
    ? { tone: "failed", text: error }
    : tooShort
      ? { tone: "block", text: tr("text_decision_foot_block", "Enter at least {count} characters of remarks to reject.", { count: minLength }) }
      : { tone: "ready", text: tr("text_decision_foot_ready", "Rejecting closes this request and records your remarks with the decision.") };

  return (
    <KitDialog archetype="review" open={open} onClose={onClose} busy={busy} labelledBy="attendance-decision-title">
      <DialogFrame titleId="attendance-decision-title" title={title} subtitle={subject} icon={XCircle} tone="danger" onSubmit={(event) => void submit(event)}
        onClose={onClose} closeLabel={tr("text_close", "Close")} closeDisabled={busy} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tr("text_cancel", "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="danger" icon={XCircle} busy={busy}>{busy ? tr("text_saving", "Saving…") : tr("text_reject", "Reject")}</DialogButton>
          </>
        )}>
        <DialogBody>
          {error ? <InlineError message={error} /> : null}
          {person || (facts && facts.length > 0) ? (
            <DialogSection id="attendance-decision-request" icon={ClipboardList} tone="info" title={tr("text_decision_request", "Request")}>
              {person ? <PersonChip label={tr("text_decision_requester", "Requester")} name={person.name} meta={person.meta} locale={locale} missingText={tr("text_not_available", "Not available")} /> : null}
              {facts && facts.length > 0 ? <FactList items={facts} label={tr("text_decision_request", "Request")} /> : null}
            </DialogSection>
          ) : null}
          <DialogSection id="attendance-decision-remarks-head" icon={MessageSquareText} tone="danger" title={tr("text_rejection_remarks", "Rejection remarks")} grow>
            <FilledField as="textarea" id="attendance-decision-remarks" className={popup.grow} required label={tr("text_rejection_remarks", "Rejection remarks")} value={remarks}
              onChange={(event) => setRemarks(event.target.value)} onBlur={() => setTouched(true)} maxLength={REMARKS_MAX}
              error={touched && tooShort ? tr("text_min_characters", "At least {count} characters.", { count: minLength }) : undefined}
              hint={tr("text_remarks_count", "{count}/{max}", { count: remarks.length, max: REMARKS_MAX })} />
          </DialogSection>
          <Callout tone="danger" title={tr("text_decision_what_happens", "What happens")}>
            {consequence ?? tr("text_decision_consequence", "The request is closed as rejected. The employee sees your remarks and can raise a new request.")}
          </Callout>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
