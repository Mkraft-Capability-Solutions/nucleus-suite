"use client";

import { useState } from "react";
import { CalendarDays, CheckCircle2, FolderKanban, MessageSquareText, RotateCcw, Scale, Timer, UserRound, XCircle } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, PersonChip, Pill, StatTiles, type DialogTone, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import type { DecisionResult, ProjectOption, TeamMemberWeek } from "@/lib/timesheets/api-types";
import { DECISIONS, type Decision } from "@/lib/timesheets/week";
import { REASON_MIN } from "@/lib/validations/timesheets";
import popup from "../../attendance/AttendancePopups.module.css";
import { ApiError, sendJson, useSubmitKey } from "../../workspaceHttp";
import { formatDate, formatHours, type Text } from "../format";
import { projectLabel, WEEK_STATUS_KEY } from "./model";

const REASON_MAX = 1000;
const DECISION_TITLE: Record<Decision, string> = { approve: "decision_title_approve", return: "decision_title_return", reject: "decision_title_reject" };
const DECISION_LOOK: Record<Decision, { icon: typeof CheckCircle2; tone: DialogTone; intent: "success" | "warning" | "danger" }> = {
  approve: { icon: CheckCircle2, tone: "ok", intent: "success" },
  return: { icon: RotateCcw, tone: "warn", intent: "warning" },
  reject: { icon: XCircle, tone: "danger", intent: "danger" },
};
const STATUS_TONE: Record<TeamMemberWeek["status"], DialogTone> = { empty: "neutral", draft: "neutral", returned: "warn", submitted: "info", partial: "info", approved: "ok", rejected: "danger" };

/** Review panel for one employee's week: who, the hours by project, the decision as cards and the reason it needs. */
export default function TimesheetDecisionDialog({ tx, locale, weekStart, member, decision: initial, projects, onClose, onDone }: {
  tx: Text; locale: string; weekStart: string; member: TeamMemberWeek; decision: Decision; projects: ReadonlyMap<string, ProjectOption>; onClose: () => void; onDone: () => void;
}) {
  const [decision, setDecision] = useState<Decision>(initial);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const submitKey = useSubmitKey();
  const needsReason = decision !== "approve";
  const reasonInvalid = needsReason && reason.trim().length < REASON_MIN;
  const look = DECISION_LOOK[decision];
  const hours = formatHours(locale, member.totalMinutes);
  const week = formatDate(locale, weekStart);

  const confirm = async () => {
    setTouched(true);
    if (reasonInvalid) {
      document.getElementById("timesheet-decision-reason")?.focus();
      return;
    }
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await sendJson<DecisionResult>("/api/v1/timesheets/week/decision", { method: "POST", body: { weekStart, employeeId: member.employeeId, decision, ...(reason.trim() ? { reason: reason.trim() } : {}) }, idempotencyKey: submitKey.current() }, tx("decision_failed"));
      submitKey.reset();
      onDone();
    } catch (error) {
      setFailure(error instanceof ApiError && error.message ? error.message : tx("decision_failed"));
    } finally {
      setBusy(false);
    }
  };

  const status: FootStatusValue = failure
    ? { tone: "failed", text: failure }
    : touched && reasonInvalid
      ? { tone: "block", text: tx("reason_required") }
      : { tone: needsReason && reasonInvalid ? "idle" : "ready", text: tx(`decision_foot_${decision}`, { name: member.name, hours, date: week }) };

  return (
    <KitDialog archetype="review" open onClose={onClose} busy={busy} labelledBy="timesheet-decision-title">
      <DialogFrame titleId="timesheet-decision-title" title={tx(DECISION_TITLE[decision])} subtitle={tx("decision_subject", { name: member.name, date: week })}
        icon={look.icon} tone={look.tone} onSubmit={(event) => { event.preventDefault(); void confirm(); }} onClose={onClose} closeLabel={tx("cancel")} closeDisabled={busy}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tx("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent={look.intent} icon={look.icon} busy={busy}>{tx(decision)}</DialogButton>
          </>
        )}>
        <DialogBody>
          <DialogSection id="timesheet-decision-who" icon={UserRound} tone="info" title={tx("decision_employee")}
            action={<Pill tone={STATUS_TONE[member.status]}>{tx(WEEK_STATUS_KEY[member.status])}</Pill>}>
            <PersonChip label={tx("decision_employee")} name={member.name} meta={[member.employeeCode]} locale={locale} />
            <StatTiles items={[
              { id: "total", icon: Timer, label: tx("kpi_total"), value: hours },
              { id: "billable", icon: Scale, label: tx("kpi_billable"), value: formatHours(locale, member.billableMinutes), tone: "ok" },
              { id: "days", icon: CalendarDays, label: tx("kpi_days"), value: String(member.daysLogged) },
            ]} />
          </DialogSection>
          {member.rows.length > 0 ? (
            <DialogSection id="timesheet-decision-projects" icon={FolderKanban} tone="info" title={tx("decision_hours_by_project")}>
              <FactList label={tx("decision_hours_by_project")} items={member.rows.map((row) => ({
                id: row.key,
                label: tx("decision_project_task", { project: projectLabel(projects.get(row.projectId), row.projectId), task: row.task }),
                value: formatHours(locale, row.totalMinutes),
              }))} />
            </DialogSection>
          ) : null}
          <DialogSection id="timesheet-decision-choice" icon={look.icon} tone={look.tone} title={tx("decision_choice")}>
            <ChoiceCards<Decision> name="timesheet-decision" size="sm" labelledBy="timesheet-decision-choice" value={decision}
              onChange={(next) => { submitKey.reset(); setDecision(next); setFailure(null); }}
              options={DECISIONS.map((value) => ({ value, label: tx(value), description: tx(`decision_${value}_hint`), icon: DECISION_LOOK[value].icon, tone: DECISION_LOOK[value].tone }))} />
          </DialogSection>
          <DialogSection id="timesheet-decision-reason-head" icon={MessageSquareText} tone={look.tone} title={tx("reason")} grow>
            {failure ? <InlineError message={failure} /> : null}
            <FilledField as="textarea" id="timesheet-decision-reason" className={popup.grow} label={tx("reason")} required={needsReason} rows={3} maxLength={REASON_MAX} value={reason}
              hint={needsReason ? undefined : tx("reason_optional_hint")} error={touched && reasonInvalid ? tx("reason_required") : undefined}
              onChange={(event) => { submitKey.reset(); setReason(event.target.value); }} onBlur={() => setTouched(true)} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
