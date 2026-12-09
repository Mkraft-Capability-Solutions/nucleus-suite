"use client";

import { useState, type FormEvent } from "react";
import { ArrowUpRight, CircleCheck, CircleX, PencilLine, ShieldAlert } from "lucide-react";
import { Field, Input, Textarea } from "@/design/redesign/ui";
import { Callout, CheckList, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, PersonChip, type Choice, type FootStatusValue } from "@/components/ui/dialog-kit";
import { userErrorMessage } from "@/lib/errors/user-message";
import { acceptProposal, resolveException, type AttendanceException, type ResolveInput } from "./data";
import { dayLabel, humanise } from "./format";
import { useAtt } from "./i18n";
import { useNotify } from "./shared";

type Action = ResolveInput["action"];
/** Minimum reason lengths enforced by the API: accepting a proposal 3 characters, every other resolution 10. */
const MIN_REASON_ACCEPT = 3;
const MIN_REASON_OTHER = 10;
const ACTIONS: ReadonlyArray<Action> = ["amend", "accept_proposal", "reject", "escalate"];
const ACTION_STYLE: Record<Action, Pick<Choice<Action>, "icon" | "tone">> = {
  amend: { icon: PencilLine, tone: "info" },
  accept_proposal: { icon: CircleCheck, tone: "ok" },
  reject: { icon: CircleX, tone: "danger" },
  escalate: { icon: ArrowUpRight, tone: "warn" },
};

/** Settles one attendance exception (amend, accept the proposal, reject or escalate) with a reason for the audit trail. */
export default function ResolveException({ exception, onClose, onSaved }: { exception: AttendanceException; onClose: () => void; onSaved: () => void }) {
  const { t, tc, locale } = useAtt("Exceptions");
  const notify = useNotify();
  const [action, setAction] = useState<Action>(exception.proposal ? "accept_proposal" : "amend");
  const [amendedValue, setAmendedValue] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const options = ACTIONS.filter((entry) => entry !== "accept_proposal" || exception.proposal);
  const min = action === "accept_proposal" ? MIN_REASON_ACCEPT : MIN_REASON_OTHER;
  const reasonOk = reason.trim().length >= min;
  const valueOk = action !== "amend" || amendedValue.trim() !== "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!valueOk) next.amendedValue = t("err_value");
    if (!reasonOk) next.reason = t("err_reason", { min });
    setErrors(next);
    if (next.amendedValue || next.reason) {
      document.getElementById(next.amendedValue ? "ex-value" : "ex-reason")?.focus();
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      if (action === "accept_proposal") await acceptProposal(exception.id, reason.trim());
      else await resolveException(exception.id, { action, reason: reason.trim(), ...(action === "amend" ? { amendedValue: amendedValue.trim() } : {}) });
      notify.success(action === "escalate" ? t("toast_escalated") : t("toast_settled"), `${exception.employee_name ?? tc("employee")} · ${dayLabel(exception.date, locale)}`);
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : !valueOk || !reasonOk ? { tone: "idle", text: t(`hint_${action}`) }
      : { tone: action === "reject" ? "warn" : "ready", text: t(`foot_${action}`) };

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="resolve-title" busy={saving}>
      <DialogFrame titleId="resolve-title" title={t("drawer_title")} subtitle={`${dayLabel(exception.date, locale, true)} · ${humanise(exception.kind)}`} icon={ShieldAlert} tone="warn"
        onClose={onClose} closeLabel={tc("cancel")} closeDisabled={saving} onSubmit={(event) => void submit(event)} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{tc("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent={action === "reject" ? "danger" : "success"} busy={saving}>{t("save_decision")}</DialogButton>
          </>
        )}>
        <DialogBody>
          <PersonChip label={tc("employee")} name={exception.employee_name ?? exception.employee_code} meta={[exception.employee_code]} locale={locale} />
          <FactList items={[
            { id: "kind", label: t("th_exception"), value: humanise(exception.kind) },
            ...(exception.severity ? [{ id: "severity", label: t("severity"), value: humanise(exception.severity) }] : []),
            ...(exception.age_days !== null && exception.age_days >= 0 ? [{ id: "age", label: t("th_age"), value: t("age_days", { count: exception.age_days }) }] : []),
            ...(exception.detail ? [{ id: "detail", label: t("detail"), value: exception.detail }] : []),
          ]} />
          {exception.proposal && <Callout tone="info">{t("proposed_correction", { proposal: exception.proposal })}</Callout>}
          <DialogSection id="ex-action-head" step={1} done title={t("decision")}>
            <ChoiceCards<Action> name="ex-action" size="sm" labelledBy="ex-action-head" value={action} onChange={(next) => { setAction(next); setErrors({}); }}
              options={options.map((entry) => ({ value: entry, label: t(`action_${entry}`), ...ACTION_STYLE[entry] }))} />
          </DialogSection>
          {action === "amend" && (
            <DialogSection id="ex-value-head" step={2} done={valueOk} title={t("corrected_value")}>
              <Field id="ex-value" label={t("corrected_value")} required error={errors.amendedValue} hint={t("corrected_hint")}>
                <Input id="ex-value" maxLength={100} value={amendedValue} onChange={(event) => setAmendedValue(event.target.value)} aria-invalid={Boolean(errors.amendedValue)} />
              </Field>
            </DialogSection>
          )}
          <DialogSection id="ex-reason-head" step={action === "amend" ? 3 : 2} done={reasonOk} title={tc("reason")} grow>
            <Field id="ex-reason" label={tc("reason")} required error={errors.reason} hint={tc("audit_hint")}>
              <Textarea id="ex-reason" rows={4} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={Boolean(errors.reason)} />
            </Field>
          </DialogSection>
          <CheckList items={[{ id: "min", severity: reasonOk ? "ok" : "info", text: t("err_reason", { min }) }]} />
          {failure && <InlineError message={failure} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
