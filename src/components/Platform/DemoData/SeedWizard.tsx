"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, DatabaseZap, Play } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, DialogSection, WizardRail, type FootStatusValue, type RailStep } from "@/components/ui/dialog-kit";
import { AppModal } from "@/components/ui/overlay/AppOverlay";
import { newIdempotencyKey, previewDemoData, runDemoData } from "./client";
import { fieldId } from "./Field";
import type { DemoT } from "./i18n";
import { buildSeedRequest, mapServerErrors, validateAll, validateStep, type FieldError, type WizardState, type WizardStep } from "./options";
import { CurrencyStep, ModulesStep, type ModuleOption } from "./StepsScope";
import { CompanyStep, PeopleStep } from "./StepsSetup";
import { PreviewStep, SEED_STEPS, STEP_ICON, SeedSummary, type SeedBusy } from "./SeedWizardParts";
import type { DemoDataReport, PlatformTenant } from "./types";
import styles from "./SeedWizard.module.css";

/**
 * Five-step seed wizard in the kit's wizard container: company → people → currency → modules & documents →
 * preview (dry run) and run. A live summary of the configuration sits beside every step.
 * The container is the kit's wizard size (AppModal "xl") opened directly rather than through KitDialog, because the
 * logo step opens the on-device photo editor (its own dialog) and the outer focus trap must let it take focus.
 * Backdrop clicks never close it; Escape and the close button do, except while a request runs.
 */
export default function SeedWizard({ open, onClose, state, setState, tenants, modules, k, locale, onRun }: {
  open: boolean;
  onClose: () => void;
  state: WizardState;
  setState: (next: WizardState) => void;
  tenants: readonly PlatformTenant[];
  modules: readonly ModuleOption[];
  k: DemoT;
  locale: string;
  onRun: () => void;
}) {
  const [step, setStep] = useState<WizardStep>(1);
  const [visited, setVisited] = useState<WizardStep>(1);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [busy, setBusy] = useState<SeedBusy>("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<DemoDataReport | null>(null);
  const [result, setResult] = useState<DemoDataReport | null>(null);
  const runKey = useRef<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const update = (patch: Partial<WizardState>) => {
    setState({ ...state, ...patch });
    setPreview(null);
    setResult(null);
    runKey.current = null;
  };

  const focusFirst = (list: readonly FieldError[]) => {
    const first = list[0];
    if (!first) return;
    requestAnimationFrame(() => {
      const el = document.getElementById(fieldId(first.field)) ?? bodyRef.current?.querySelector<HTMLElement>("[aria-invalid='true'], input, select");
      el?.focus();
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  };

  // A step is reachable only when every earlier step validates.
  const firstInvalid = SEED_STEPS.find((s) => s < 5 && validateStep(s, state).length > 0) ?? 5;

  const moveTo = (target: WizardStep) => {
    setStep(target);
    setVisited((current) => (target > current ? target : current));
  };

  /** Shows a server rejection under the right wizard fields and jumps to the first failing step; false when nothing maps. */
  const showServerErrors = (details: ReadonlyArray<{ field?: string; issue?: string }> | undefined): boolean => {
    const mapped = mapServerErrors(details ?? []);
    const first = mapped[0];
    if (!first) return false;
    setErrors(mapped);
    moveTo(first.step);
    focusFirst(mapped.filter((e) => e.step === first.step));
    return true;
  };

  const go = (target: WizardStep) => {
    if (target > step) {
      for (const s of SEED_STEPS.filter((x) => x >= step && x < target)) {
        const list = validateStep(s, state);
        if (list.length > 0) { moveTo(s); setErrors(list); focusFirst(list); return; }
      }
    }
    setErrors([]);
    moveTo(target);
  };

  const runPreview = async () => {
    const list = validateAll(state);
    if (list.length > 0) { setErrors(list); return; }
    setBusy("preview");
    setProblem(null);
    const response = await previewDemoData(buildSeedRequest(state, true), k("err_request"));
    setBusy("idle");
    if (response.ok) setPreview(response.data);
    else if (!showServerErrors(response.error.problem?.details)) setProblem(response.error.message);
  };

  const run = async () => {
    if (!preview) return;
    runKey.current ??= newIdempotencyKey();
    setBusy("run");
    setProblem(null);
    const response = await runDemoData(buildSeedRequest(state, false), runKey.current, k("err_request"));
    setBusy("idle");
    if (response.ok) { setResult(response.data); runKey.current = null; onRun(); }
    else if (!showServerErrors(response.error.problem?.details)) setProblem(response.error.message);
  };

  const close = () => { if (busy === "idle") onClose(); };
  const railState = (s: WizardStep): RailStep["state"] => {
    if (s === step) return result && s === 5 ? "done" : "current";
    if (s > visited || s > firstInvalid) return "todo";
    return s < 5 && validateStep(s, state).length > 0 ? "error" : "done";
  };
  const steps: RailStep[] = SEED_STEPS.map((s) => ({ id: String(s), label: k(`step_${s}`), state: railState(s) }));
  const stepErrors = errors.length > 0;
  const status: FootStatusValue = busy === "preview" ? { tone: "loading", text: k("state_previewing") }
    : busy === "run" ? { tone: "loading", text: k("state_running") }
      : problem ? { tone: "failed", text: problem }
        : step < 5 ? (stepErrors ? { tone: "block", text: k("foot_fix_step") } : { tone: "idle", text: k("foot_step", { n: step, total: SEED_STEPS.length }) })
          : result ? { tone: "ready", text: k("foot_run_done") }
            : preview && preview.errors.length === 0 ? { tone: "ready", icon: Play, text: k("foot_run_ready") }
              : preview ? { tone: "block", text: k("foot_preview_errors") }
                : { tone: "idle", text: k("hint_preview_first") };
  const StepIcon = STEP_ICON[step];
  const stepProps = { state, update, errors, k, locale };

  return (
    <AppModal size="xl" open={open} disableEnforceFocus onClose={(_event, reason) => { if (reason !== "backdropClick") close(); }} aria-labelledby="demo-seed-title">
      {open && (
        <DialogFrame as="div" titleId="demo-seed-title" icon={DatabaseZap} hue={6} title={k("seed_title")} subtitle={k("seed_lead")}
          onClose={close} closeLabel={k("action_close")} closeDisabled={busy !== "idle"} status={status}
          progress={<WizardRail steps={steps} label={k("aria_steps")} onStep={busy === "idle" ? (id) => go(Number(id) as WizardStep) : undefined}
            stepLabel={(index, item) => k("step_heading", { n: index + 1, total: SEED_STEPS.length, name: item.label })} />}
          actions={(
            <>
              {step === 1
                ? <DialogButton onClick={close} disabled={busy !== "idle"}>{k("action_cancel")}</DialogButton>
                : <DialogButton icon={ArrowLeft} disabled={busy !== "idle"} onClick={() => go((step - 1) as WizardStep)}>{k("action_back")}</DialogButton>}
              {step < 5
                ? <DialogButton variant="primary" disabled={busy !== "idle"} onClick={() => go((step + 1) as WizardStep)}>{k("action_next")}<ArrowRight size={16} aria-hidden="true" /></DialogButton>
                : result
                  ? <DialogButton variant="primary" onClick={close}>{k("action_done")}</DialogButton>
                  : <DialogButton variant="primary" intent="success" icon={Play} busy={busy === "run"} disabled={busy !== "idle" || !preview || preview.errors.length > 0} onClick={() => void run()}>{k("action_run")}</DialogButton>}
            </>
          )}>
          <DialogBody aside={<SeedSummary state={state} tenants={tenants} moduleCount={modules.length} k={k} locale={locale} />} asideLabel={k("summary_eyebrow")} asideWidth="lg">
            <div ref={bodyRef} className={styles.stack} aria-live="polite">
              {step < 5 ? (
                <DialogSection id="demo-seed-step-head" icon={StepIcon} hue={6} title={k("step_heading", { n: step, total: SEED_STEPS.length, name: k(`step_${step}`) })}>
                  {step === 1 && <CompanyStep {...stepProps} tenants={tenants} />}
                  {step === 2 && <PeopleStep {...stepProps} />}
                  {step === 3 && <CurrencyStep {...stepProps} />}
                  {step === 4 && <ModulesStep {...stepProps} modules={modules} />}
                </DialogSection>
              ) : (
                <PreviewStep errors={errors} busy={busy} problem={problem} preview={preview} result={result} k={k} locale={locale}
                  onPreview={() => void runPreview()} onRun={() => void run()} />
              )}
            </div>
          </DialogBody>
        </DialogFrame>
      )}
    </AppModal>
  );
}
