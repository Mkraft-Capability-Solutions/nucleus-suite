"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, FilePlus2, Send } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { DialogBody, DialogButton, DialogFrame, InlineError, KitDialog, WizardRail, type FootStatusValue, type RailStep } from "@/components/ui/dialog-kit";
import { ApiError, errorMessage, getData, sendJson, useSubmitKey, type Employee, type Translate } from "../workspaceHttp";
import type { RequisitionRegister } from "./types";
import { NS } from "./useRecruitmentData";
import { FIELD_ORDER, FIELD_STEP, REQUISITION_STEPS, firstStepWithError, stepErrors, validateRequisition, type RequisitionForm, type RequisitionStep } from "./requisition-rules";
import { ApprovalStep, HeadcountStep, ReviewStep, RoleStep } from "./RequisitionSteps";
import { RequisitionSummary, type QuotaPreview } from "./RequisitionSummary";

type Props = {
  t: Translate;
  register: RequisitionRegister;
  people: Employee[];
  defaultManagerId: string | null;
  onClose: () => void;
  onCreated: (code: string) => void;
};

/** Builds the quota-preview query for the draft, or null while the draft cannot be checked yet. */
function previewQueryOf(form: RequisitionForm): string | null {
  const params = new URLSearchParams({ previewRequisitionType: form.requisitionType, previewPositions: String(Number(form.positions) || 1) });
  if (form.requisitionType === "replacement") {
    if (!form.againstPositionCode.trim()) return null;
    params.set("previewAgainstPositionCode", form.againstPositionCode.trim());
  } else {
    if (!form.departmentId || !form.designation.trim()) return null;
    params.set("previewDepartmentId", form.departmentId);
    params.set("previewDesignation", form.designation.trim());
  }
  if (form.overrideRequested) {
    params.set("previewOverride", "true");
    if (form.overrideReason.trim()) params.set("previewOverrideReason", form.overrideReason.trim());
  }
  return params.toString();
}

/**
 * Create-requisition wizard: role → headcount & budget → hiring manager & approval → review. The summary shows the
 * requisition card built from the entries and the server's own quota verdict (GET /api/v1/requisition-register
 * preview); submit posts to POST /api/v1/requisition-register with one Idempotency-Key per logical submit.
 */
export default function RequisitionModal({ t, register, people, defaultManagerId, onClose, onCreated }: Props) {
  const { locale } = useTranslation();
  const [form, setForm] = useState<RequisitionForm>({
    title: "", departmentId: register.departments[0]?.id ?? "", designation: "", positions: "1", budget: "",
    hiringManagerEmployeeId: defaultManagerId ?? "", requisitionType: "addition", againstPositionCode: "", replacingEmployeeId: "",
    overrideRequested: false, overrideReason: "",
  });
  const [step, setStep] = useState<RequisitionStep>("role");
  const [touched, setTouched] = useState<Partial<Record<RequisitionStep, boolean>>>({});
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ key: string; state: QuotaPreview } | null>(null);
  const submitKey = useSubmitKey();

  const errors = useMemo(() => ({ ...validateRequisition(form, register.overrideReasonMinLength, t), ...serverErrors }), [form, register.overrideReasonMinLength, t, serverErrors]);
  const shown = Object.fromEntries(Object.entries(errors).filter(([field]) => serverErrors[field] || touched[FIELD_STEP[field] ?? "review"]));
  const previewQuery = useMemo(() => previewQueryOf(form), [form]);

  useEffect(() => {
    if (!previewQuery) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setPreview({ key: previewQuery, state: { status: "loading" } });
      getData<RequisitionRegister>(`/api/v1/requisition-register?${previewQuery}`, t(`${NS}.text_preview_failed`, "The quota check could not be run."), controller.signal)
        .then((data) => setPreview({ key: previewQuery, state: data.preview ? { status: "ready", value: data.preview } : { status: "error", message: t(`${NS}.text_preview_failed`, "The quota check could not be run.") } }))
        .catch((error: unknown) => { if (!controller.signal.aborted) setPreview({ key: previewQuery, state: { status: "error", message: errorMessage(error, t(`${NS}.text_preview_failed`, "The quota check could not be run.")) } }); });
    }, 400);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [previewQuery, t]);
  const quota: QuotaPreview = !previewQuery ? { status: "idle" } : preview && preview.key === previewQuery ? preview.state : { status: "loading" };
  const quotaBlocked = quota.status === "ready" && !quota.value.gate.allowed && !form.overrideRequested;

  const update = <K extends keyof RequisitionForm>(key: K, value: RequisitionForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setServerErrors({});
    setFormError(null);
    submitKey.reset();
  };
  const focusFirst = (errs: Record<string, string>, only?: RequisitionStep) => {
    const field = FIELD_ORDER.find((name) => errs[name] && (!only || FIELD_STEP[name] === only));
    if (field) window.requestAnimationFrame(() => document.getElementById(`req-${field}`)?.focus());
  };

  const index = REQUISITION_STEPS.indexOf(step);
  const goNext = () => {
    setTouched((current) => ({ ...current, [step]: true }));
    if (stepErrors(errors, step).length > 0) { focusFirst(errors, step); return; }
    setStep(REQUISITION_STEPS[index + 1] ?? "review");
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (step !== "review") { goNext(); return; }
    setTouched({ role: true, headcount: true, approval: true, review: true });
    const local = validateRequisition(form, register.overrideReasonMinLength, t);
    if (busy) return;
    const target = firstStepWithError(local);
    if (target) { setStep(target); focusFirst(local, target); return; }
    setBusy(true);
    setFormError(null);
    try {
      const result = await sendJson<{ code: string }>("/api/v1/requisition-register", {
        method: "POST",
        idempotencyKey: submitKey.current(),
        body: {
          title: form.title.trim(), departmentId: form.departmentId, designation: form.designation.trim() || undefined,
          requisitionType: form.requisitionType, positions: Number(form.positions), hiringManagerEmployeeId: form.hiringManagerEmployeeId,
          againstPositionCode: form.requisitionType === "replacement" ? form.againstPositionCode.trim() : undefined,
          replacingEmployeeId: form.requisitionType === "replacement" ? form.replacingEmployeeId : undefined,
          ctcMaxMinor: Math.round(Number(form.budget) * 100),
          overrideRequested: form.overrideRequested, overrideReason: form.overrideRequested ? form.overrideReason.trim() : undefined,
        },
      }, t(`${NS}.text_requisition_failed`, "The requisition could not be created."));
      submitKey.reset();
      onCreated(result.code ?? "");
    } catch (error) {
      setFormError(errorMessage(error, t(`${NS}.text_requisition_failed`, "The requisition could not be created.")));
      if (error instanceof ApiError) {
        setServerErrors(error.fields);
        const serverStep = firstStepWithError(error.fields);
        if (serverStep) { setStep(serverStep); focusFirst(error.fields, serverStep); }
      }
    } finally {
      setBusy(false);
    }
  };

  const labels: Record<RequisitionStep, string> = {
    role: t(`${NS}.text_step_role`, "Role"),
    headcount: t(`${NS}.text_step_headcount`, "Headcount and budget"),
    approval: t(`${NS}.text_step_approval`, "Manager and approval"),
    review: t(`${NS}.text_step_review`, "Review"),
  };
  const rail: RailStep[] = REQUISITION_STEPS.map((id, i) => ({
    id, label: labels[id],
    state: id === step ? "current" : touched[id] && stepErrors(errors, id).length > 0 ? "error" : i < index || touched[id] ? "done" : "todo",
  }));
  const noDepartments = register.departments.length === 0;
  const status: FootStatusValue = formError ? { tone: "failed", text: formError }
    : noDepartments ? { tone: "block", text: t(`${NS}.text_no_departments`, "No departments exist yet. Create a department before raising a requisition.") }
      : quotaBlocked ? { tone: "warn", text: t(`${NS}.text_foot_quota_blocked`, "The sanctioned quota does not allow this requisition; request an override in the approval step.") }
        : step === "review" ? { tone: "ready", text: t(`${NS}.text_foot_review`, "Submitting saves {count, plural, one {# position} other {# positions}} for {title} as a draft requisition.", { count: Number(form.positions) || 0, title: form.title.trim() }) }
          : { tone: "idle", text: t(`${NS}.text_foot_step`, "Step {n} of {total}: {label}", { n: index + 1, total: REQUISITION_STEPS.length, label: labels[step] }) };
  const stepProps = { t, form, errors: shown, update, register, people };

  return (
    <KitDialog archetype="wizard" open onClose={onClose} labelledBy="req-title-heading" busy={busy}>
      <DialogFrame onSubmit={submit} titleId="req-title-heading" icon={FilePlus2} hue={3} onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")} closeDisabled={busy}
        title={t(`${NS}.text_open_requisition`, "Open new job requisition")} subtitle={t(`${NS}.text_requisition_subtitle`, "Sanctioned manpower quota and replacement code verification")}
        progress={<WizardRail steps={rail} label={t(`${NS}.text_steps`, "Steps")} onStep={(id) => setStep(id as RequisitionStep)}
          stepLabel={(i, s) => t(`${NS}.text_foot_step`, "Step {n} of {total}: {label}", { n: i + 1, total: rail.length, label: s.label })} />}
        status={status}
        actions={(
          <>
            {index > 0 ? <DialogButton icon={ArrowLeft} onClick={() => setStep(REQUISITION_STEPS[index - 1] ?? "role")} disabled={busy}>{t(`${NS}.text_back`, "Back")}</DialogButton>
              : <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>}
            {step === "review"
              ? <DialogButton type="submit" variant="primary" intent="success" icon={Send} busy={busy} disabled={noDepartments}>{busy ? t(`${NS}.text_submitting`, "Submitting…") : t(`${NS}.text_submit_requisition`, "Submit requisition")}</DialogButton>
              : <DialogButton type="submit" variant="primary" icon={ArrowRight} disabled={noDepartments}>{t(`${NS}.text_next`, "Next")}</DialogButton>}
          </>
        )}>
        <DialogBody asideWidth="lg" asideLabel={t(`${NS}.text_card_preview`, "Requisition preview")}
          aside={<RequisitionSummary t={t} form={form} register={register} people={people} quota={quota} locale={locale} />}>
          {formError && <InlineError message={formError} />}
          {step === "role" && <RoleStep {...stepProps} />}
          {step === "headcount" && <HeadcountStep {...stepProps} />}
          {step === "approval" && <ApprovalStep {...stepProps} />}
          {step === "review" && <ReviewStep {...stepProps} locale={locale} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
