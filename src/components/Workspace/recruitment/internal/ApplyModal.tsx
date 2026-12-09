"use client";

import { useState, type FormEvent } from "react";
import { FilledField } from "@/components/Common/FilledField";
import { Megaphone, Send } from "lucide-react";
import { CheckList, DialogButton, DialogSection, FactList, InlineError } from "@/components/ui/dialog-kit";
import { ApiError, errorMessage, useSubmitKey, type Translate } from "../../workspaceHttp";
import { useTranslation } from "@/context/I18nContext";
import Dialog from "./Dialog";
import { checkLabel } from "./labels";
import { IM_NS, LIMITS, type InternalJob } from "./types";
import { postJson } from "./useInternalJobs";

type Props = { t: Translate; job: InternalJob; onClose: () => void; onApplied: (role: string) => void };

/** POST /api/v1/internal-jobs/applications. Eligibility is re-evaluated on the server; one application per job. */
export default function ApplyModal({ t, job, onClose, onApplied }: Props) {
  const { locale } = useTranslation();
  const [statement, setStatement] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const key = useSubmitKey();
  const role = job.designation ?? job.title ?? job.code ?? "";
  const invalid = statement.trim().length < LIMITS.statementMin;
  const error = touched && invalid ? t(`${IM_NS}.statement_error`, "Write at least {min} characters.", { min: LIMITS.statementMin }) : undefined;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (busy || invalid) return;
    setBusy(true);
    setFormError(null);
    try {
      await postJson(`/api/v1/internal-jobs/applications`, { requisitionId: job.requisitionId, statement: statement.trim() }, key.current(), t(`${IM_NS}.action_failed`, "The action could not be completed."));
      key.reset();
      onApplied(role);
    } catch (caught) {
      setFormError(caught instanceof ApiError && caught.code === "IJP_ALREADY_APPLIED"
        ? t(`${IM_NS}.already_applied`, "You have already applied for this internal job.")
        : caught instanceof ApiError && caught.code === "IJP_NOT_ELIGIBLE"
          ? t(`${IM_NS}.not_eligible`, "You do not meet every eligibility rule")
          : errorMessage(caught, t(`${IM_NS}.action_failed`, "The action could not be completed.")));
    } finally {
      setBusy(false);
    }
  };

  const missing = t(`${IM_NS}.not_recorded`, "Not recorded");
  const checks = job.myEligibility?.checks ?? [];
  return (
    <Dialog id="ijp-apply" archetype="review" icon={Megaphone} hue={3} title={t(`${IM_NS}.apply_title`, "Apply for {role}", { role })} subtitle={t(`${IM_NS}.apply_hint`, "Your current manager is notified when you apply.")}
      closeLabel={t(`${IM_NS}.close`, "Close")} busy={busy} onClose={onClose} onSubmit={submit}
      status={formError ? { tone: "failed", text: formError } : invalid ? { tone: "idle", text: t(`${IM_NS}.apply_foot_write`, "Write your statement to the recruiter, then submit.") } : { tone: "ready", text: t(`${IM_NS}.apply_foot_ready`, "Submitting sends your application to the recruiter and notifies your manager.") }}
      actions={(
        <>
          <DialogButton onClick={onClose} disabled={busy}>{t("common.cancel", "Cancel")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent="success" icon={Send} busy={busy} disabled={touched && invalid}>{busy ? t(`${IM_NS}.submitting`, "Submitting…") : t(`${IM_NS}.submit_application`, "Submit application")}</DialogButton>
        </>
      )}>
      {formError && <InlineError message={formError} />}
      <DialogSection id="ijp-apply-job" step={1} done title={t(`${IM_NS}.apply_job_heading`, "The job")}>
        <FactList items={[
          { id: "dept", label: t(`${IM_NS}.department`, "Department"), value: job.department ?? missing },
          { id: "location", label: t(`${IM_NS}.target_location`, "Work location"), value: job.posting.targetLocation || missing },
          { id: "manager", label: t(`${IM_NS}.hiring_manager_label`, "Hiring manager"), value: job.hiringManager ?? missing },
        ]} />
        {job.posting.summary && <p>{job.posting.summary}</p>}
        {checks.length > 0 && <CheckList items={checks.map((check) => ({ id: check.rule, severity: check.passed ? "ok" : "block", text: checkLabel(t, check, locale) }))} label={t(`${IM_NS}.apply_eligibility`, "Your eligibility")} />}
      </DialogSection>
      <DialogSection id="ijp-apply-statement" step={2} done={!invalid} grow title={t(`${IM_NS}.statement`, "Why this role (statement to the recruiter)")}>
        <FilledField as="textarea" id="ijp-statement" rows={8} required label={t(`${IM_NS}.statement`, "Why this role (statement to the recruiter)")}
          value={statement} maxLength={LIMITS.statementMax} error={error} onBlur={() => setTouched(true)}
          hint={t(`${IM_NS}.char_count`, "{count}/{max}", { count: statement.length, max: LIMITS.statementMax })}
          onChange={(event) => { setStatement(event.target.value); key.reset(); setFormError(null); }} />
      </DialogSection>
    </Dialog>
  );
}
