"use client";

import { useState, type FormEvent } from "react";
import { FilledField } from "@/components/Common/FilledField";
import { ArrowRightLeft, Check, Send, X as XIcon } from "lucide-react";
import { Callout, DialogButton, DialogSection, FactList, InlineError, PersonChip } from "@/components/ui/dialog-kit";
import { useTranslation } from "@/context/I18nContext";
import { ApiError, errorMessage, useSubmitKey, type Translate } from "../../workspaceHttp";
import Dialog from "./Dialog";
import { actionLabel, stageLabel } from "./labels";
import { IM_NS, LIMITS, NEXT_STAGE, type ActionName, type InternalApplication, type Stage } from "./types";
import { postJson } from "./useInternalJobs";

type Props = { t: Translate; application: InternalApplication; action: ActionName; today: string; onClose: () => void; onDone: (name: string, stage: Stage) => void };

type Result = { id: string; stage: Stage; mobilityRequestId: string | null };

/**
 * One transition of an internal application (POST /api/v1/internal-jobs/applications/:id). Decline needs a reason;
 * handoff needs the transfer effective date and a transition plan. The body carries the application version.
 */
export default function ActionModal({ t, application, action, today, onClose, onDone }: Props) {
  const { locale } = useTranslation();
  const [text, setText] = useState("");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const key = useSubmitKey();
  const title = actionLabel(t, action, NEXT_STAGE[application.stage]);
  const who = application.applicant.name ?? application.applicant.code ?? "";

  const errors: Record<string, string> = {};
  if (action === "decline" && text.trim().length < LIMITS.reasonMin) errors.text = t(`${IM_NS}.reason_error`, "Give a reason of at least {min} characters.", { min: LIMITS.reasonMin });
  if (action === "handoff") {
    if (!effectiveDate) errors.effectiveDate = t(`${IM_NS}.date_error`, "Enter a date.");
    if (!text.trim()) errors.text = t(`${IM_NS}.plan_error`, "Describe the transition plan.");
  }
  const shown = touched ? { ...errors, ...fieldErrors } : fieldErrors;

  const body = (): Record<string, unknown> => {
    const value = text.trim();
    switch (action) {
      case "acknowledge":
        return { action, version: application.version, comment: value || undefined };
      case "advance":
        return { action, version: application.version, note: value || undefined };
      case "decline":
        return { action, version: application.version, reason: value };
      case "withdraw":
        return { action, version: application.version, reason: value || undefined };
      case "handoff":
        return { action, version: application.version, effectiveDate, developmentPlan: value };
      default: {
        const exhaustive: never = action;
        return exhaustive;
      }
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (busy || Object.keys(errors).length > 0) return;
    setBusy(true);
    setFormError(null);
    try {
      const result = await postJson<Result>(`/api/v1/internal-jobs/applications/${encodeURIComponent(application.id)}`, body(), key.current(), t(`${IM_NS}.action_failed`, "The action could not be completed."));
      key.reset();
      onDone(who, result.stage);
    } catch (caught) {
      setFormError(caught instanceof ApiError && caught.code === "VERSION_CONFLICT"
        ? t(`${IM_NS}.version_conflict`, "Someone else updated this application. Close this dialog and refresh.")
        : errorMessage(caught, t(`${IM_NS}.action_failed`, "The action could not be completed.")));
      if (caught instanceof ApiError) setFieldErrors(caught.fields.developmentPlan ? { text: caught.fields.developmentPlan } : {});
    } finally {
      setBusy(false);
    }
  };

  const textLabel = action === "handoff"
    ? t(`${IM_NS}.development_plan`, "Transition and development plan")
    : action === "decline" || action === "withdraw"
      ? t(`${IM_NS}.reason`, "Reason")
      : action === "acknowledge" ? t(`${IM_NS}.comment`, "Comment to the recruiter") : t(`${IM_NS}.note`, "Note");
  const required = action === "decline" || action === "handoff";

  const destructive = action === "decline" || action === "withdraw";
  const blocked = touched && Object.keys(errors).length > 0;
  const missing = t(`${IM_NS}.not_recorded`, "Not recorded");
  return (
    <Dialog id="ijp-action" archetype="review" icon={action === "handoff" ? ArrowRightLeft : destructive ? XIcon : Check} tone={destructive ? "danger" : "ok"} title={title}
      subtitle={[application.role, application.department].filter(Boolean).join(" · ") || undefined}
      headerExtra={<PersonChip label={t(`${IM_NS}.applicant`, "Applicant")} name={who || null} locale={locale} missingText={missing} meta={[application.applicant.designation, application.applicant.department]} />}
      closeLabel={t(`${IM_NS}.close`, "Close")} busy={busy} onClose={onClose} onSubmit={submit}
      status={formError ? { tone: "failed", text: formError } : blocked ? { tone: "block", text: t(`${IM_NS}.action_foot_blocked`, "Complete the highlighted fields to continue.") } : { tone: destructive ? "warn" : "ready", text: t(`${IM_NS}.action_foot_ready`, "Confirming records “{action}” for {name}, now at {from}.", { name: who, from: stageLabel(t, application.stage), action: title }) }}
      actions={(
        <>
          <DialogButton onClick={onClose} disabled={busy}>{t("common.cancel", "Cancel")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent={destructive ? "danger" : "success"} icon={Send} busy={busy}>{busy ? t(`${IM_NS}.submitting`, "Submitting…") : title}</DialogButton>
        </>
      )}>
      {formError && <InlineError message={formError} />}
      <DialogSection id="ijp-action-who" step={1} done title={t(`${IM_NS}.action_application_heading`, "The application")}>
        <FactList items={[
          { id: "stage", label: t(`${IM_NS}.current_stage`, "Current stage"), value: stageLabel(t, application.stage) },
          { id: "location", label: t(`${IM_NS}.target_location`, "Work location"), value: application.targetLocation ?? missing },
          { id: "manager", label: t(`${IM_NS}.current_manager_label`, "Current manager"), value: application.manager.name ?? missing },
          { id: "applied", label: t(`${IM_NS}.applied_on_label`, "Applied on"), value: new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium" }).format(new Date(application.appliedOn)) },
        ]} />
        {application.statement && <Callout tone="info" title={t(`${IM_NS}.statement_heading`, "Applicant's statement")}>{application.statement}</Callout>}
        {action === "handoff" && <Callout tone="warn">{t(`${IM_NS}.handoff_hint`, "Creates and submits a transfer request in the employee transfer workflow. The employee record changes only when that request is approved and completed.")}</Callout>}
        {action === "acknowledge" && <Callout tone="info">{t(`${IM_NS}.acknowledge_hint`, "Acknowledging confirms you were told. It does not approve or block the move.")}</Callout>}
      </DialogSection>
      <DialogSection id="ijp-action-detail" step={2} done={!shown.text && !shown.effectiveDate && (!required || text.trim() !== "")} grow title={textLabel}>
        {action === "handoff" && (
          <FilledField id="ijp-effective" type="date" required min={today} label={t(`${IM_NS}.effective_date`, "Transfer effective date")} value={effectiveDate} error={shown.effectiveDate}
            onChange={(event) => { setEffectiveDate(event.target.value); key.reset(); }} />
        )}
        <FilledField as="textarea" id="ijp-text" rows={6} required={required} label={textLabel} hint={required ? undefined : t(`${IM_NS}.optional`, "(optional)")}
          value={text} maxLength={action === "handoff" ? LIMITS.planMax : LIMITS.noteMax} error={shown.text} onBlur={() => setTouched(true)}
          onChange={(event) => { setText(event.target.value); key.reset(); setFieldErrors({}); }} />
      </DialogSection>
    </Dialog>
  );
}
