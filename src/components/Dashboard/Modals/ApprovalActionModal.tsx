"use client";

import { useState, type FormEvent } from "react";
import { CheckCircle2, ClipboardCheck, CornerUpRight, FileText, Undo2, XCircle } from "lucide-react";
import { useT } from "@/hooks/useT";
import { isDecidable, useApprovalDecision, type ApprovalItem } from "./ApprovalDecisionForm";
import { FilledField } from "@/components/Common/FilledField";
import NotAvailable from "@/components/Common/NotAvailable";
import {
  Callout, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, Pill, type Choice, type FootStatusValue,
} from "@/components/ui/dialog-kit";

/**
 * Approve / reject / return a queue item through POST /api/v1/workspace/approvals (Idempotency-Key + If-Match).
 * Only the decisions the server lists for the item (`item.actions`) are enabled. Re-route has no workflow
 * transition (no per-item reassignment API), so it stays visible but disabled with the reason.
 * `onSubmit` is called only after the server accepted the decision. Kit "review": a side panel next to the queue.
 */
const NS = "components.Dashboard.Modals.ApprovalActionModal";
const REASON_MIN = 3;
const REASON_MAX = 1000;
type Decision = "approve" | "reject" | "return" | "reroute";
type Props = { isOpen: boolean; onClose: () => void; item: (Partial<ApprovalItem> & { name?: string; type?: string }) | null; initialAction?: Decision; onSubmit?: (result: { id: string; actionType: string; remarks: string; item: unknown }) => void };

export default function ApprovalActionModal(props: Props) {
  if (!props.isOpen || !props.item) return null;
  return <ApprovalActionForm key={`${props.item.id}:${props.initialAction ?? "approve"}`} {...props} />;
}

function ApprovalActionForm({ onClose, item, initialAction = "approve", onSubmit }: Props) {
  const { t, locale } = useT();
  const { decide, busy, error, setError } = useApprovalDecision(NS);
  const [action, setAction] = useState<Decision>(initialAction);
  const [remarks, setRemarks] = useState("");
  const decidable = isDecidable(item);
  const allowed = new Set(decidable ? item.actions ?? [] : []);
  const enabled = (decision: Decision) => decision !== "reroute" && allowed.has(decision);

  const options: ReadonlyArray<Choice<Decision>> = [
    { value: "approve", icon: CheckCircle2, tone: "ok", label: t(`${NS}.content_text_9`, "Approve").trim(), disabled: !enabled("approve") },
    { value: "reject", icon: XCircle, tone: "danger", label: t(`${NS}.content_text_10`, "Reject").trim(), disabled: !enabled("reject") },
    { value: "return", icon: Undo2, tone: "warn", label: t(`${NS}.text_return`, "Return"), description: t(`${NS}.text_return_hint`, "Sends the item back to the requester."), disabled: !enabled("return") },
    { value: "reroute", icon: CornerUpRight, tone: "neutral", label: t(`${NS}.content_text_11`, "Re-route").trim(), description: t(`${NS}.text_reroute_short`, "Not supported by the approval workflow."), disabled: true },
  ];
  const reason = !decidable
    ? t(`${NS}.text_not_decidable`, "This item is not linked to an approval record, so no decision can be recorded.")
    : action === "reroute"
      ? t(`${NS}.text_reroute_unavailable`, "Re-routing is not supported by the approval workflow. Use Return to send the item back to the requester.")
      : !enabled(action)
        ? t(`${NS}.text_decision_not_allowed`, "This decision is not available for the item in its current state.")
        : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!decidable || reason) return;
    if (remarks.trim().length < REASON_MIN) document.getElementById("approval-remarks")?.focus();
    if (await decide(item, action, remarks)) {
      onSubmit?.({ id: item.id, actionType: action, remarks: remarks.trim(), item });
      onClose();
    }
  };
  const updated = item?.updatedAt ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.updatedAt)) : null;
  const subject = item?.title || item?.name || "";
  const kind = item?.feature || item?.type || "";
  const status: FootStatusValue = error
    ? { tone: "failed", text: error }
    : reason
      ? { tone: "block", text: reason }
      : busy
        ? { tone: "loading", text: t(`${NS}.text_saving`, "Recording…") }
        : remarks.trim().length < REASON_MIN
          ? { tone: "idle", text: t(`${NS}.text_foot_reason`, "Give a reason of at least 3 characters to record the decision.") }
          : { tone: "ready", text: t(`${NS}.text_foot_ready`, "{decision, select, approve {Approving} reject {Rejecting} other {Returning}} {title} is recorded with your reason in the audit trail.", { decision: action, title: subject || kind }) };
  const intent = action === "approve" ? "success" : action === "reject" ? "danger" : "primary";
  const confirmLabel = action === "approve" ? t(`${NS}.button_approve`, "Approve request") : action === "reject" ? t(`${NS}.button_reject`, "Reject request") : action === "return" ? t(`${NS}.button_return`, "Return to requester") : t(`${NS}.text_confirm`, "Confirm decision");

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="approval-action-title" busy={busy}>
      <DialogFrame
        titleId="approval-action-title"
        title={t(`${NS}.text_title`, "Decide approval request")}
        subtitle={t(`${NS}.text_subtitle`, "Every decision is recorded with your reason in the audit trail.")}
        icon={ClipboardCheck}
        hue={2}
        headerExtra={kind ? <Pill hue={2}>{kind}</Pill> : null}
        onClose={onClose}
        closeLabel={t(`${NS}.content_title_8`, "Close")}
        closeDisabled={busy}
        onSubmit={submit}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.content_text_19`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent={intent} busy={busy} disabled={Boolean(reason)}>{busy ? t(`${NS}.text_saving`, "Recording…") : confirmLabel}</DialogButton>
          </>
        )}
      >
        <DialogBody>
          <DialogSection id="approval-request-head" icon={FileText} hue={2} title={t(`${NS}.text_request`, "Request")}>
            <FactList items={[
              { id: "title", label: t(`${NS}.text_item`, "Item"), value: subject || <NotAvailable /> },
              { id: "type", label: t(`${NS}.text_type`, "Type"), value: kind || <NotAvailable /> },
              { id: "updated", label: t(`${NS}.text_updated`, "Last updated"), value: updated ?? <NotAvailable /> },
            ]} />
          </DialogSection>
          <DialogSection id="approval-decision-head" step={1} done={!reason} title={t(`${NS}.text_decision`, "Decision")}>
            <ChoiceCards name="approval-decision" size="sm" labelledBy="approval-decision-head" options={options} value={action} onChange={(next) => { setAction(next); setError(""); }} />
            {reason && !error ? <Callout tone="warn">{reason}</Callout> : null}
          </DialogSection>
          <DialogSection id="approval-reason-head" step={2} done={remarks.trim().length >= REASON_MIN} grow title={t(`${NS}.text_reason`, "Reason")}>
            <FilledField as="textarea" id="approval-remarks" required label={t(`${NS}.text_reason`, "Reason")} rows={4} maxLength={REASON_MAX} value={remarks} disabled={Boolean(reason) || busy}
              hint={t(`${NS}.text_reason_count`, "{count}/{max}", { count: remarks.length, max: REASON_MAX })}
              onChange={(e) => { setRemarks(e.target.value); setError(""); }} />
          </DialogSection>
          {error ? <InlineError message={error} /> : null}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
