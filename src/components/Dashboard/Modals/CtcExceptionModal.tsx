"use client";

import { useRef, useState } from "react";
import { CircleCheckBig, CircleX, FileText, ShieldAlert, TrendingUp } from "lucide-react";
import { useT } from "@/hooks/useT";
import { FilledField } from "@/components/Common/FilledField";
import {
  Callout, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, PersonChip, Pill, StatTiles,
  type Choice, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { isDecidable, useApprovalDecision, type ApprovalItem } from "./ApprovalDecisionForm";

/**
 * CTC exception decision (review panel). Decisions go only through POST /api/v1/workspace/approvals (Idempotency-Key +
 * If-Match) for a real approval-queue item ({ resource, id, version, actions }). No demo request is ever shown: values
 * not supplied by the caller render as "not available". CTC exceptions are not yet a workflow resource, so an item
 * without a linked approval record renders its decision disabled with the reason. Money via Intl in the request's
 * currency; with no currency the figures are plain numbers, never an assumed one.
 */
const NS = "components.Dashboard.Modals.CtcExceptionModal";
const TITLE_ID = "ctc-title";
const REASON_MIN = 3;
const REASON_MAX = 1000;

type CtcRequest = Partial<ApprovalItem> & {
  candidateName?: string; role?: string; department?: string; hiringManager?: string;
  approvedBandMax?: number; requestedCtc?: number; currency?: string; justification?: string;
};
type Props = { isOpen: boolean; onClose: () => void; requestData?: CtcRequest | null; onApprove?: (r: unknown) => void; onReject?: (r: unknown) => void };
type Decision = "approve" | "reject";

export default function CtcExceptionModal({ isOpen, onClose, requestData, onApprove, onReject }: Props) {
  const { decide, busy, error, setError } = useApprovalDecision(NS);
  return (
    <KitDialog archetype="review" open={isOpen} onClose={onClose} labelledBy={TITLE_ID} busy={busy}>
      {isOpen && <CtcDecision data={requestData ?? {}} onClose={onClose} decide={decide} busy={busy} error={error} setError={setError} onApprove={onApprove} onReject={onReject} />}
    </KitDialog>
  );
}

function CtcDecision({ data, onClose, decide, busy, error, setError, onApprove, onReject }: {
  data: CtcRequest; onClose: () => void; busy: boolean; error: string; setError: (message: string) => void;
  decide: (item: ApprovalItem, decision: string, reason: string) => Promise<boolean>;
  onApprove?: (r: unknown) => void; onReject?: (r: unknown) => void;
}) {
  const { t, locale } = useT();
  const [decision, setDecision] = useState<Decision | "">("");
  const [remarks, setRemarks] = useState("");
  const remarksRef = useRef<HTMLTextAreaElement>(null);
  const { candidateName, requestedCtc } = data;
  const decidable = isDecidable(data);
  const na = t(`${NS}.text_not_available`, "Not available");
  const can = (value: Decision) => decidable && (data.actions ?? []).includes(value);
  const money = (value?: number) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return na;
    try {
      return data.currency ? new Intl.NumberFormat(locale, { style: "currency", currency: data.currency, maximumFractionDigits: 0 }).format(value) : new Intl.NumberFormat(locale).format(value);
    } catch {
      return new Intl.NumberFormat(locale).format(value);
    }
  };
  const variance = typeof data.requestedCtc === "number" && typeof data.approvedBandMax === "number" && data.approvedBandMax > 0
    ? { amount: data.requestedCtc - data.approvedBandMax, pct: new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format((data.requestedCtc - data.approvedBandMax) / data.approvedBandMax) }
    : null;
  const reason = remarks.trim();

  const act = async () => {
    if (!isDecidable(data) || !decision || busy) return;
    if (reason.length < REASON_MIN) {
      setError(t(`${NS}.text_reason_required`, "Give a reason for this decision (at least 3 characters)."));
      remarksRef.current?.focus();
      return;
    }
    if (await decide(data, decision, remarks)) {
      (decision === "approve" ? onApprove : onReject)?.({ ...data, decision, remarks: reason });
      onClose();
    }
  };

  const choices: ReadonlyArray<Choice<Decision>> = [
    { value: "approve", tone: "ok", icon: CircleCheckBig, label: t(`${NS}.text_approve_out-of-band_ctc`, "Approve out-of-band CTC"), disabled: !can("approve"),
      description: t(`${NS}.text_approve_hint`, "Authorises the offer above the approved band.") },
    { value: "reject", tone: "danger", icon: CircleX, label: t(`${NS}.text_reject_exception`, "Reject exception"), disabled: !can("reject"),
      description: t(`${NS}.text_reject_hint`, "The offer must stay within the approved band.") },
  ];

  const status = ((): FootStatusValue => {
    if (error) return { tone: "failed", text: error };
    if (!decidable) return { tone: "block", text: t(`${NS}.text_foot_no_workflow`, "No decision can be recorded: this request is not linked to an approval record.") };
    if (!decision) return { tone: "idle", text: t(`${NS}.text_foot_choose`, "Choose to approve or reject the exception.") };
    if (reason.length < REASON_MIN) return { tone: "idle", text: t(`${NS}.text_foot_reason`, "Give a reason of at least 3 characters to record the decision.") };
    if (decision === "reject") return { tone: "warn", text: t(`${NS}.text_foot_reject`, "Rejecting declines the exception for {name}.", { name: candidateName || data.title || na }) };
    return variance
      ? { tone: "ready", text: t(`${NS}.text_foot_approve_amount`, "Approving authorises {requested}, {over} above the band maximum.", { requested: money(requestedCtc), over: money(variance.amount) }) }
      : { tone: "ready", text: t(`${NS}.text_foot_approve`, "Approving authorises the requested CTC for {name}.", { name: candidateName || data.title || na }) };
  })();

  return (
    <DialogFrame as="div" titleId={TITLE_ID} icon={TrendingUp} tone="warn" onClose={onClose} closeDisabled={busy} closeLabel={t(`${NS}.text_close`, "Close")}
      title={t(`${NS}.text_talent_ctc_exception_approval`, "Talent CTC exception approval")}
      subtitle={data.title || t(`${NS}.text_out_of_band_subtitle`, "Out-of-band budget authorization")}
      headerExtra={<Pill tone="warn">{data.status || na}</Pill>}
      status={status}
      actions={(
        <>
          <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
          <DialogButton variant="primary" intent={decision === "reject" ? "danger" : "success"} busy={busy} disabled={!decision || !can(decision)} onClick={() => void act()}>
            {decision === "reject" ? t(`${NS}.text_reject_exception`, "Reject exception") : decision === "approve" ? t(`${NS}.text_approve_out-of-band_ctc`, "Approve out-of-band CTC") : t(`${NS}.text_record_decision`, "Record decision")}
          </DialogButton>
        </>
      )}>
      <DialogBody>
        <PersonChip label={t(`${NS}.label_candidate`, "Candidate")} name={data.candidateName ?? null} meta={[data.role, data.department]} locale={locale} missingText={na} hue={5} />
        <DialogSection id="ctc-request" icon={FileText} tone="info" title={t(`${NS}.text_request_heading`, "The request")}>
          <FactList items={[
            { id: "role", label: t(`${NS}.label_role`, "Role"), value: data.role || na, tone: data.role ? undefined : "muted" },
            { id: "department", label: t(`${NS}.label_department`, "Department"), value: data.department || na, tone: data.department ? undefined : "muted" },
            { id: "manager", label: t(`${NS}.label_hiring_manager`, "Hiring manager"), value: data.hiringManager || na, tone: data.hiringManager ? undefined : "muted" },
            { id: "status", label: t(`${NS}.text_current_status`, "Current status"), value: data.status || na, tone: data.status ? undefined : "muted" },
          ]} />
          <StatTiles items={[
            { id: "band", label: t(`${NS}.text_approved_band_max`, "Approved band (max)"), value: money(data.approvedBandMax) },
            { id: "requested", label: t(`${NS}.text_requested_ctc`, "Requested CTC"), value: money(data.requestedCtc), tone: "info" },
            { id: "variance", label: t(`${NS}.text_budget_variance`, "Budget variance"), value: variance ? money(variance.amount) : na, note: variance?.pct, tone: variance && variance.amount > 0 ? "danger" : "neutral" },
          ]} />
        </DialogSection>
        <DialogSection id="ctc-justification" icon={ShieldAlert} tone="warn" title={t(`${NS}.text_business_justification_market_compa-rati`, "Business justification")}>
          <Callout tone="neutral">{data.justification || na}</Callout>
        </DialogSection>
        {!decidable && <Callout tone="warn">{t(`${NS}.text_no_workflow`, "This request is not linked to an approval record. CTC exceptions are not yet a workflow resource, so no decision can be recorded here.")}</Callout>}
        <DialogSection id="ctc-decision" step={1} done={Boolean(decision)} title={t(`${NS}.text_decision_heading`, "Decision")}>
          <ChoiceCards name="ctc-decision" size="sm" options={choices} value={decision} labelledBy="ctc-decision" onChange={(value) => { setDecision(value); setError(""); }} />
        </DialogSection>
        <DialogSection id="ctc-reason" step={2} done={reason.length >= REASON_MIN} grow title={t(`${NS}.text_reason_heading`, "Reason")}>
          <FilledField as="textarea" id="ctc-remarks" ref={remarksRef} required label={t(`${NS}.text_executive_decision_remarks`, "Decision reason (required)")} rows={4} maxLength={REASON_MAX} value={remarks}
            disabled={!decidable || busy} onChange={(e) => { setRemarks(e.target.value); setError(""); }}
            hint={t(`${NS}.text_reason_count`, "{count}/{max}", { count: remarks.length, max: REASON_MAX })} />
        </DialogSection>
        {error && <InlineError message={error} />}
      </DialogBody>
    </DialogFrame>
  );
}
