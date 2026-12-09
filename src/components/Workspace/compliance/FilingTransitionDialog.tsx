"use client";

import { useState, type FormEvent } from "react";
import { ClipboardCheck, FileText, Workflow } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, FactList, KitDialog, OptionalMark, Pill, type Choice, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { NS, fieldErrors, formatDate, useSubmit, useT, type Problem } from "./api";
import { bandLabel, bandTone, filingActionLabel, filingActionTone, filingFacts, filingStatusLabel } from "./filing-view";
import type { FilingRow } from "./types";
import local from "./ComplianceDialogs.module.css";

/**
 * Moves one filing through its workflow: POST /api/v1/operations/filings/{id}/{action} with If-Match (the row version)
 * and an Idempotency-Key. Only the actions the register API marks as allowed are offered.
 */

const NOTE_MIN = 3;
const NOTE_MAX = 1000;
const ACK_MAX = 160;

export function FilingTransitionDialog({ filing, onClose, onDone }: { filing: FilingRow; onClose: () => void; onDone: (message: string) => void }) {
  const { t, locale } = useT();
  const allowed = filing.actions.filter((a) => a.allowed);
  const [action, setAction] = useState(allowed[0]?.action ?? "");
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const { submit, pending } = useSubmit();
  const chosen = allowed.find((a) => a.action === action) ?? null;
  const needsAck = action === "file" || action === "accept";
  const errors = fieldErrors(problem);
  const reasonError = reason.trim().length > 0 && reason.trim().length < NOTE_MIN ? t(`${NS}.err_reason_short`, "Enter at least 3 characters.") : errors.reason;
  const ackError = ack.trim().length > 0 && ack.trim().length < NOTE_MIN ? t(`${NS}.err_ack_short`, "Enter at least 3 characters.") : errors.acknowledgementReference;
  const valid = chosen !== null && reason.trim().length >= NOTE_MIN && (!ack.trim() || ack.trim().length >= NOTE_MIN);
  const formName = filing.formCode ?? t(`${NS}.not_recorded`, "Not recorded");
  const period = filing.period ?? "";
  const close = () => { if (!pending) onClose(); };

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (!valid) {
      document.getElementById(!chosen ? "filing-action" : reason.trim().length < NOTE_MIN ? "filing-reason" : "filing-ack")?.focus();
      return;
    }
    setProblem(null);
    const body: Record<string, string> = { reason: reason.trim() };
    if (needsAck && ack.trim()) body.acknowledgementReference = ack.trim();
    const result = await submit(`/api/v1/operations/filings/${encodeURIComponent(filing.id)}/${encodeURIComponent(action)}`, body,
      t(`${NS}.filing_action_failed`, "The filing could not be updated."), { "If-Match": String(filing.version) });
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    onDone(t(`${NS}.filing_action_done`, "{form} {period} updated.", { form: formName, period }));
  };

  const options: Array<Choice<string>> = allowed.map((a) => ({
    value: a.action,
    label: filingActionLabel(t, a.action, a.label),
    description: a.approval
      ? t(`${NS}.filing_moves_to_approval`, "Moves the filing to {status} · an approver's decision", { status: filingStatusLabel(t, a.to) })
      : t(`${NS}.filing_moves_to`, "Moves the filing to {status}", { status: filingStatusLabel(t, a.to) }),
    tone: filingActionTone(a.action),
  }));
  const intent = chosen && filingActionTone(chosen.action) === "danger" ? "danger" : "success";
  const status: FootStatusValue | null = allowed.length === 0
    ? null
    : problem
      ? { tone: "failed", text: problem.message }
      : !chosen
        ? { tone: "idle", text: t(`${NS}.filing_foot_pick`, "Choose what to record for this filing.") }
        : reason.trim().length < NOTE_MIN
          ? { tone: "block", text: t(`${NS}.filing_foot_note`, "Add a review note of at least 3 characters to record the action.") }
          : { tone: "ready", text: t(`${NS}.filing_foot_ready`, "“{action}” moves {form} {period} from {from} to {to}.", { action: filingActionLabel(t, chosen.action, chosen.label), form: formName, period, from: filingStatusLabel(t, filing.status), to: filingStatusLabel(t, chosen.to) }) };

  return (
    <KitDialog archetype="review" open onClose={close} labelledBy="filing-transition-title" busy={pending}>
      <DialogFrame titleId="filing-transition-title" icon={ClipboardCheck} tone={bandTone(filing.band)} onSubmit={(event) => void send(event)} onClose={close} closeDisabled={pending}
        title={t(`${NS}.filing_review_title`, "Review and file: {form} · {period}", { form: formName, period })}
        subtitle={filing.dueDate ? t(`${NS}.filing_sub_due`, "{band} · due {date}", { band: bandLabel(t, filing.band), date: formatDate(filing.dueDate, locale) ?? "" }) : bandLabel(t, filing.band)}
        headerExtra={<Pill tone={bandTone(filing.band)}>{filingStatusLabel(t, filing.status)}</Pill>}
        closeLabel={t(`${NS}.close`, "Close")}
        status={status}
        actions={allowed.length === 0 ? <DialogButton onClick={close}>{t(`${NS}.close`, "Close")}</DialogButton> : (
          <>
            <DialogButton onClick={close} disabled={pending}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent={intent} busy={pending}>
              {pending ? t(`${NS}.saving`, "Saving…") : chosen ? filingActionLabel(t, chosen.action, chosen.label) : t(`${NS}.filing_submit`, "Record action")}
            </DialogButton>
          </>
        )}>
        <DialogBody>
          <DialogSection id="filing-facts-head" icon={FileText} tone="info" title={t(`${NS}.filing_facts`, "Filing")}>
            <FactList items={filingFacts(t, filing, locale)} label={t(`${NS}.filing_facts`, "Filing")} />
            {filing.notes ? <div><p className={local.quoteLabel}>{t(`${NS}.filing_notes`, "Notes")}</p><p className={local.quote}>{filing.notes}</p></div> : null}
          </DialogSection>
          {allowed.length === 0 ? (
            <EmptyState icon={Workflow} title={t(`${NS}.filing_no_actions`, "No workflow action is open for a filing that is {status}.", { status: filingStatusLabel(t, filing.status) })} />
          ) : (
            <>
              <DialogSection id="filing-action-head" step={1} done={chosen !== null} title={t(`${NS}.filing_action`, "Action")}>
                <ChoiceCards name="filing-action" size="sm" firstId="filing-action" labelledBy="filing-action-head" options={options} value={action}
                  onChange={(next) => { setAction(next); setProblem(null); }} />
              </DialogSection>
              <DialogSection id="filing-note-head" step={2} done={valid} grow title={t(`${NS}.filing_note_head`, "Note for the record")}>
                {needsAck && (
                  <FilledField id="filing-ack" maxLength={ACK_MAX} value={ack} onChange={(e) => setAck(e.target.value)} error={ackError || undefined}
                    label={<>{t(`${NS}.filing_ack_ref_label`, "Acknowledgement reference")} <OptionalMark>{t(`${NS}.optional`, "(optional)")}</OptionalMark></>} />
                )}
                <FilledField as="textarea" id="filing-reason" className={local.growField} required label={t(`${NS}.filing_reason`, "Reason / review note")} rows={3} maxLength={NOTE_MAX} value={reason}
                  onChange={(e) => setReason(e.target.value)} error={reasonError || undefined} autoFocus
                  hint={t(`${NS}.text_count`, "{count}/{max}", { count: reason.length, max: NOTE_MAX })} />
              </DialogSection>
            </>
          )}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
