"use client";

import { useState, type FormEvent } from "react";
import { HardHat, Send } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, GridFull, KitDialog, OptionalMark, PersonChip, type FootStatusValue } from "@/components/ui/dialog-kit";
import { NS, fieldErrors, todayIso, useSubmit, useT, type Problem } from "./api";
import { ACCIDENT_EMPTY, ACCIDENT_LIMITS, ACCIDENT_ORDER, ACCIDENT_REQUIRED, accidentBody, validateAccident, type AccidentField, type AccidentForm } from "./accident-form";
import { AccidentSummary } from "./AccidentSummary";
import { countBlank } from "./dialog-math";
import local from "./ComplianceDialogs.module.css";

/**
 * Form 18 notice of an accident or dangerous occurrence (Section 88, Factories Act 1948), posted to
 * POST /api/v1/compliance (action "accident"). The server decides whether the accident is notifiable.
 */
export default function AccidentDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { t, locale } = useT();
  const [form, setForm] = useState<AccidentForm>(ACCIDENT_EMPTY);
  const [touched, setTouched] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const { submit, pending } = useSubmit();
  const today = todayIso();
  const checks = validateAccident(form, today, t);
  const errors: Partial<Record<AccidentField, string>> = { ...(fieldErrors(problem) as Partial<Record<AccidentField, string>>), ...(touched ? checks : {}) };
  const blank = countBlank(form, ACCIDENT_REQUIRED);
  const set = (key: AccidentField) => (event: { target: { value: string } }) => {
    setForm((current) => ({ ...current, [key]: event.target.value }));
    setProblem(null);
  };
  const close = () => { if (!pending) onClose(); };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (pending) return;
    const first = ACCIDENT_ORDER.find((key) => checks[key]);
    if (first) {
      document.getElementById(`acc-${first}`)?.focus();
      return;
    }
    setProblem(null);
    const result = await submit("/api/v1/compliance", accidentBody(form), t(`${NS}.acc_failed`, "The Form 18 notice could not be recorded."));
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    onSaved();
  };

  const field = (key: AccidentField, label: string, props: { type?: string; min?: number; max?: number | string; step?: string; optional?: boolean; hint?: string } = {}) => (
    <FilledField id={`acc-${key}`} type={props.type ?? "text"} min={props.min} max={props.max} step={props.step} required={ACCIDENT_REQUIRED.includes(key)}
      label={props.optional ? <>{label} <OptionalMark>{t(`${NS}.optional`, "(optional)")}</OptionalMark></> : label}
      value={form[key]} error={errors[key]} hint={props.hint} onChange={set(key)} disabled={pending} />
  );
  const done = (keys: AccidentField[]) => keys.every((key) => (ACCIDENT_REQUIRED.includes(key) ? form[key].trim() !== "" : true) && !checks[key]);

  const status: FootStatusValue = problem
    ? { tone: "failed", text: problem.message }
    : blank > 0
      ? { tone: touched ? "block" : "idle", text: t(`${NS}.acc_foot_missing`, "{count, plural, one {# required field is still empty.} other {# required fields are still empty.}}", { count: blank }) }
      : Object.keys(checks).length > 0
        ? { tone: "block", text: t(`${NS}.acc_foot_invalid`, "Correct the highlighted fields to record the notice.") }
        : { tone: "ready", text: t(`${NS}.acc_foot_ready`, "Recording adds {name}'s accident to the Form 18 register.", { name: form.injuredPersonName.trim() }) };

  return (
    <KitDialog archetype="form" open onClose={close} labelledBy="acc-title" busy={pending}>
      <DialogFrame titleId="acc-title" icon={HardHat} tone="warn" onSubmit={(event) => void save(event)} onClose={close} closeDisabled={pending}
        title={t(`${NS}.acc_dialog_title`, "Record Form 18 accident notice")}
        subtitle={t(`${NS}.acc_dialog_sub`, "Notice of an accident or dangerous occurrence under Section 88 of the Factories Act 1948.")}
        closeLabel={t(`${NS}.close`, "Close")}
        headerExtra={form.injuredPersonName.trim() ? (
          <PersonChip label={t(`${NS}.acc_name`, "Injured person name")} name={form.injuredPersonName.trim()} locale={locale} tone="warn"
            meta={[form.tokenNo.trim() || null, form.occupation.trim() || null]} />
        ) : null}
        status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={pending}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Send} busy={pending}>
              {pending ? t(`${NS}.saving`, "Saving…") : t(`${NS}.acc_submit`, "Record Form 18 notice")}
            </DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t(`${NS}.acc_summary`, "Notice summary")} aside={<AccidentSummary form={form} errors={checks} blank={blank} t={t} locale={locale} />}
          after={(
            <DialogSection id="acc-follow-head" step={3} done={done(["lostWorkdays", "inspectorateNotifiedOn", "investigatingOfficer", "remedialActions"])} grow
              title={t(`${NS}.acc_step_follow`, "Impact and follow-up")}>
              <DialogGrid columns={3}>
                {field("lostWorkdays", t(`${NS}.acc_lost`, "Lost workdays"), { type: "number", min: ACCIDENT_LIMITS.lostMin, max: ACCIDENT_LIMITS.lostMax, step: String(ACCIDENT_LIMITS.lostStep) })}
                {field("inspectorateNotifiedOn", t(`${NS}.acc_notified`, "Notified to inspectorate on"), { type: "date", max: today, optional: true })}
                {field("investigatingOfficer", t(`${NS}.acc_officer`, "Investigating safety officer"), { optional: true })}
              </DialogGrid>
              <FilledField as="textarea" id="acc-remedialActions" className={local.growField} rows={3} maxLength={ACCIDENT_LIMITS.textMax} required
                label={t(`${NS}.acc_remedial`, "Remedial actions mandated")} value={form.remedialActions} error={errors.remedialActions} onChange={set("remedialActions")} disabled={pending}
                hint={t(`${NS}.text_count`, "{count}/{max}", { count: form.remedialActions.length, max: ACCIDENT_LIMITS.textMax })} />
            </DialogSection>
          )}>
          <DialogSection id="acc-person-head" step={1} done={done(["injuredPersonName", "tokenNo", "occupation", "age", "sex"])} title={t(`${NS}.acc_step_person`, "Injured person")}>
            <DialogGrid columns={2}>
              {field("injuredPersonName", t(`${NS}.acc_name`, "Injured person name"))}
              {field("tokenNo", t(`${NS}.acc_token`, "Token no"))}
              {field("occupation", t(`${NS}.acc_occupation`, "Occupation"))}
              <DialogGrid columns={2}>
                {field("age", t(`${NS}.acc_age`, "Age"), { type: "number", min: ACCIDENT_LIMITS.ageMin, max: ACCIDENT_LIMITS.ageMax, optional: true })}
                {field("sex", t(`${NS}.acc_sex`, "Sex"), { optional: true })}
              </DialogGrid>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="acc-what-head" step={2} done={done(["dateOfOccurrence", "timeOfOccurrence", "exactPlace", "natureOfInjury", "causeOfAccident"])} title={t(`${NS}.acc_step_what`, "What happened")}>
            <DialogGrid columns={2}>
              <DialogGrid columns={2}>
                {field("dateOfOccurrence", t(`${NS}.acc_date`, "Date of occurrence"), { type: "date", max: today })}
                {field("timeOfOccurrence", t(`${NS}.acc_time`, "Time of occurrence"), { type: "time", optional: true })}
              </DialogGrid>
              {field("exactPlace", t(`${NS}.acc_place`, "Exact place of occurrence"))}
              <GridFull>{field("natureOfInjury", t(`${NS}.acc_injury`, "Nature of injury"))}</GridFull>
              <GridFull>
                <FilledField as="textarea" id="acc-causeOfAccident" rows={2} maxLength={ACCIDENT_LIMITS.textMax} label={<>{t(`${NS}.acc_cause`, "Immediate cause")} <OptionalMark>{t(`${NS}.optional`, "(optional)")}</OptionalMark></>}
                  value={form.causeOfAccident} error={errors.causeOfAccident} onChange={set("causeOfAccident")} disabled={pending} />
              </GridFull>
            </DialogGrid>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
