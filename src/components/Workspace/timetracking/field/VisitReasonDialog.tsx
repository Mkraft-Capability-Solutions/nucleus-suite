"use client";

import { useState, type FormEvent } from "react";
import { BadgeCheck, ClipboardList, Flag, MessageSquareText, XCircle } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogSection, InlineError, KitDialog, type FootStatusValue } from "@/components/ui/dialog-kit";
import type { FieldVisit, VisitAction } from "@/lib/field-visits/visits";
import { REASON_MIN } from "@/lib/validations/field-visits";
import popup from "../../attendance/AttendancePopups.module.css";
import { sendJson, useSubmitKey } from "../../workspaceHttp";
import type { Text } from "../format";
import { REASON_ACTION } from "./model";
import { VisitFacts, failureText } from "./VisitParts";

type ReasonAction = Exclude<VisitAction, "check-out">;
const LOOK: Record<ReasonAction, { icon: typeof Flag; tone: "danger" | "warn" | "ok"; intent: "danger" | "success" }> = {
  cancel: { icon: XCircle, tone: "danger", intent: "danger" },
  flag: { icon: Flag, tone: "warn", intent: "danger" },
  verify: { icon: BadgeCheck, tone: "ok", intent: "success" },
};

/**
 * Cancel (own open visit) as a confirmation card, or flag / verify (reviewer) as a review panel beside the list.
 * The reason is required for cancel and flag, optional for verify.
 */
export function ReasonDialog({ tx, locale, visit, action, onClose, onDone }: { tx: Text; locale: string; visit: FieldVisit; action: ReasonAction; onClose: () => void; onDone: (visit: FieldVisit) => void }) {
  const copy = REASON_ACTION[action];
  const look = LOOK[action];
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submitKey = useSubmitKey();
  const invalid = copy.required && reason.trim().length < REASON_MIN;
  const confirmCard = action === "cancel";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (invalid) {
      document.getElementById("field-reason")?.focus();
      return;
    }
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const body = { version: visit.version, ...(reason.trim() ? { reason: reason.trim() } : {}) };
      const result = await sendJson<FieldVisit>(`/api/v1/field-visits/${encodeURIComponent(visit.id)}/${action}`, { method: "POST", body, idempotencyKey: submitKey.current() }, tx("action_failed"));
      submitKey.reset();
      onDone(result);
    } catch (error) {
      setFailure(failureText(error, tx));
    } finally {
      setBusy(false);
    }
  };

  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : invalid ? { tone: touched ? "block" : "idle", text: tx("reason_required") }
      : { tone: "ready", text: tx(`${action}_foot`, { site: visit.siteName }) };
  const field = (
    <FilledField as="textarea" id="field-reason" className={confirmCard ? undefined : popup.grow} label={tx(copy.label)} required={copy.required} rows={3} maxLength={500} value={reason}
      hint={copy.required ? undefined : tx("optional")} error={touched && invalid ? tx("reason_required") : undefined}
      onChange={(event) => { submitKey.reset(); setReason(event.target.value); }} onBlur={() => setTouched(true)} />
  );

  return (
    <KitDialog archetype={confirmCard ? "confirm" : "review"} open onClose={onClose} busy={busy} labelledBy="field-reason-title">
      <DialogFrame titleId="field-reason-title" title={tx(copy.title)} subtitle={tx("visit_subject", { client: visit.clientName, site: visit.siteName })} icon={look.icon} tone={look.tone}
        onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tx("dismiss")} closeDisabled={busy} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tx("dismiss")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent={look.intent} icon={look.icon} busy={busy}>{tx(copy.title)}</DialogButton>
          </>
        )}>
        <DialogBody>
          {failure ? <InlineError message={failure} /> : null}
          {confirmCard ? (
            <>
              <Callout tone="danger" title={tx("cancel_what_happens")}>{tx("cancel_consequence")}</Callout>
              {field}
            </>
          ) : (
            <>
              <DialogSection id="field-reason-visit" icon={ClipboardList} tone="info" title={tx("visit_summary")}>
                <VisitFacts tx={tx} locale={locale} visit={visit} />
              </DialogSection>
              <DialogSection id="field-reason-head" icon={MessageSquareText} tone={look.tone} title={tx(copy.label)} grow>
                {field}
              </DialogSection>
            </>
          )}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
