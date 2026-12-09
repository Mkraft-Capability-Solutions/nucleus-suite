"use client";

import { useMemo, useState, type FormEvent } from "react";
import { Award, Briefcase, Send, UserPlus } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { Callout, CheckList, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, Eyebrow, FactList, GridFull, InlineError, KitDialog, PersonChip } from "@/components/ui/dialog-kit";
import { FilledField } from "@/components/Common/FilledField";
import { ApiError, errorMessage, sendJson, useSubmitKey, type Translate } from "../workspaceHttp";
import type { RegisterRow } from "./types";
import { NS } from "./useRecruitmentData";

type Props = {
  t: Translate;
  requisitions: RegisterRow[];
  schemeNote: string;
  onClose: () => void;
  onCreated: (name: string) => void;
};

type Form = { candidateName: string; candidateEmail: string; candidatePhone: string; requisitionId: string; note: string };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Same rules as referralIntakeSchema (src/server/talent/referral-intake.ts), with the requisition required here. */
function validate(form: Form, t: Translate): Record<string, string> {
  const errors: Record<string, string> = {};
  if (form.candidateName.trim().length < 2) errors.candidateName = t(`${NS}.err_candidate_name`, "Enter the candidate's full name.");
  if (form.candidateEmail.trim() && !EMAIL.test(form.candidateEmail.trim())) errors.candidateEmail = t(`${NS}.err_email`, "Enter a valid email address.");
  if (!form.requisitionId) errors.requisitionId = t(`${NS}.err_requisition`, "Choose the requisition the candidate is referred for.");
  return errors;
}

/**
 * Refer-candidate form: POST /api/v1/referrals with the candidate and the open requisition. The server creates
 * the candidate, the application and the referral in one transaction, with the caller as referrer.
 */
export default function ReferralModal({ t, requisitions, schemeNote, onClose, onCreated }: Props) {
  const [form, setForm] = useState<Form>({ candidateName: "", candidateEmail: "", candidatePhone: "", requisitionId: requisitions[0]?.id ?? "", note: "" });
  const { locale } = useTranslation();
  const [touched, setTouched] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submitKey = useSubmitKey();
  const errors = useMemo(() => ({ ...validate(form, t), ...serverErrors }), [form, t, serverErrors]);
  const shown = touched ? errors : serverErrors;

  const update = (key: keyof Form, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setServerErrors({});
    setFormError(null);
    submitKey.reset();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (busy || Object.keys(validate(form, t)).length > 0) return;
    setBusy(true);
    setFormError(null);
    try {
      await sendJson("/api/v1/referrals", {
        method: "POST",
        idempotencyKey: submitKey.current(),
        body: {
          candidateName: form.candidateName.trim(),
          candidateEmail: form.candidateEmail.trim() || undefined,
          candidatePhone: form.candidatePhone.trim() || undefined,
          requisitionId: form.requisitionId,
          note: form.note.trim() || undefined,
        },
      }, t(`${NS}.text_referral_failed`, "The referral could not be submitted."));
      submitKey.reset();
      onCreated(form.candidateName.trim());
    } catch (error) {
      setFormError(errorMessage(error, t(`${NS}.text_referral_failed`, "The referral could not be submitted.")));
      if (error instanceof ApiError) setServerErrors(error.fields);
    } finally {
      setBusy(false);
    }
  };

  const optional = t(`${NS}.text_optional`, "(optional)");
  const role = requisitions.find((row) => row.id === form.requisitionId);
  const roleName = role ? [role.title ?? role.position, role.department].filter(Boolean).join(" · ") : null;
  const pending = t(`${NS}.text_card_pending`, "Not entered yet");
  const local = validate(form, t);
  const blocked = requisitions.length === 0;
  const aside = (
    <>
      <Eyebrow>{t(`${NS}.text_referral_preview`, "Referral preview")}</Eyebrow>
      <PersonChip label={t(`${NS}.text_candidate`, "Candidate")} name={form.candidateName.trim() || null} missingText={pending} locale={locale} hue={6}
        meta={[form.candidateEmail.trim() || null, form.candidatePhone.trim() || null]} />
      <FactList items={[{ id: "role", label: t(`${NS}.text_proposed_role`, "Proposed role (requisition)"), value: roleName ?? pending }]} />
      <CheckList label={t(`${NS}.text_referral_checks`, "Before you submit")} items={[
        { id: "name", severity: local.candidateName ? "info" : "ok", text: t(`${NS}.err_candidate_name`, "Enter the candidate's full name.") },
        { id: "req", severity: local.requisitionId ? "info" : "ok", text: t(`${NS}.err_requisition`, "Choose the requisition the candidate is referred for.") },
        { id: "contact", severity: form.candidateEmail.trim() || form.candidatePhone.trim() ? "ok" : "info", text: t(`${NS}.text_referral_contact_tip`, "An email or phone number helps the recruiter reach the candidate.") },
      ]} />
      <Callout tone="info" icon={Award} title={t(`${NS}.text_referral_award`, "Referral award")}>{schemeNote}</Callout>
    </>
  );

  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy="ref-title" busy={busy}>
      <DialogFrame onSubmit={submit} titleId="ref-title" icon={UserPlus} hue={6} title={t(`${NS}.text_refer_candidate`, "Refer candidate")} subtitle={t(`${NS}.text_referral_subtitle`, "The candidate, the application and the referral are created together, with you as the referrer.")}
        onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")} closeDisabled={busy}
        status={formError ? { tone: "failed", text: formError } : blocked ? { tone: "block", text: t(`${NS}.text_no_open_requisitions`, "There is no open requisition to refer a candidate for. Raise a requisition first.") }
          : Object.keys(local).length > 0 ? { tone: "idle", text: t(`${NS}.text_referral_foot_fill`, "Enter the candidate and the role to submit the referral.") }
            : { tone: "ready", text: t(`${NS}.text_referral_foot_ready`, "{name} will enter the pipeline for {role} as your referral.", { name: form.candidateName.trim(), role: roleName ?? "" }) }}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Send} busy={busy} disabled={blocked}>{busy ? t(`${NS}.text_submitting`, "Submitting…") : t(`${NS}.text_submit_referral`, "Submit referral")}</DialogButton>
          </>
        )}>
        <DialogBody aside={aside} asideLabel={t(`${NS}.text_referral_preview`, "Referral preview")}>
          {formError && <InlineError message={formError} />}
          <DialogSection id="ref-sec-candidate" step={1} done={!local.candidateName && !local.candidateEmail} title={t(`${NS}.text_candidate`, "Candidate")}>
            <DialogGrid columns={2}>
              <GridFull>
                <FilledField id="ref-name" required label={t(`${NS}.text_candidate_name`, "Candidate full name")} value={form.candidateName} onChange={(e) => update("candidateName", e.target.value)} maxLength={120} error={shown.candidateName} />
              </GridFull>
              <FilledField id="ref-email" type="email" label={t(`${NS}.text_candidate_email`, "Email")} hint={optional} value={form.candidateEmail} onChange={(e) => update("candidateEmail", e.target.value)} error={shown.candidateEmail} />
              <FilledField id="ref-phone" type="tel" label={t(`${NS}.text_candidate_phone`, "Phone")} hint={optional} value={form.candidatePhone} onChange={(e) => update("candidatePhone", e.target.value)} maxLength={30} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="ref-sec-role" step={2} done={!local.requisitionId} title={t(`${NS}.text_proposed_role`, "Proposed role (requisition)")}>
            <FilledField as="select" id="ref-req" required label={t(`${NS}.text_proposed_role`, "Proposed role (requisition)")} value={form.requisitionId} onChange={(e) => update("requisitionId", e.target.value)} error={shown.requisitionId}>
              {requisitions.length === 0 && <option value="">{t(`${NS}.text_none_available`, "None available")}</option>}
              {requisitions.map((row) => <option key={row.id} value={row.id}>{[row.title ?? row.position, row.department, row.code].filter(Boolean).join(" · ")}</option>)}
            </FilledField>
          </DialogSection>
          <DialogSection id="ref-sec-note" icon={Briefcase} hue={6} grow title={t(`${NS}.text_note`, "Note to the recruiter")}>
            <FilledField as="textarea" id="ref-note" rows={5} label={t(`${NS}.text_note`, "Note to the recruiter")} hint={optional} value={form.note} onChange={(e) => update("note", e.target.value)} maxLength={500} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
