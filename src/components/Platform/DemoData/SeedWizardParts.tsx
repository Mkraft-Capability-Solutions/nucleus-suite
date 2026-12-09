"use client";

import { Building2, Coins, Eye, LayoutGrid, Play, Users } from "lucide-react";
import { CheckList, DialogButton, DialogSection, Eyebrow, FactList, InlineError, Meter, Pill, SkeletonStack, SummaryHeadline, type CheckItem } from "@/components/ui/dialog-kit";
import type { DemoT } from "./i18n";
import { validateStep, type FieldError, type WizardState, type WizardStep } from "./options";
import ReportView from "./ReportView";
import { displayName } from "./StepsSetup";
import type { DemoDataReport, PlatformTenant } from "./types";
import styles from "./SeedWizard.module.css";

export const SEED_STEPS: readonly WizardStep[] = [1, 2, 3, 4, 5];
export const STEP_ICON = { 1: Building2, 2: Users, 3: Coins, 4: LayoutGrid, 5: Eye } as const;
export type SeedBusy = "idle" | "preview" | "run";

/** Live summary beside every step: the configuration as it will be sent, and which steps still need attention. */
export function SeedSummary({ state, tenants, moduleCount, k, locale }: { state: WizardState; tenants: readonly PlatformTenant[]; moduleCount: number; k: DemoT; locale: string }) {
  const n = new Intl.NumberFormat(locale);
  const tenant = tenants.find((item) => item.slug === state.tenantSlug)?.name ?? null;
  const headcount = Number(state.headcount);
  const open = SEED_STEPS.filter((step) => step < 5 && validateStep(step, state).length > 0);
  const valid = SEED_STEPS.filter((step) => step < 5).length - open.length;
  const checks: CheckItem[] = open.map((step) => ({ id: `step-${step}`, severity: "block", text: k("summary_step_open", { name: k(`step_${step}`) }) }));
  if (checks.length === 0) checks.push({ id: "ready", severity: "ok", text: k("summary_ready") });
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const date = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso)) ? dates.format(new Date(`${iso}T00:00:00`)) : k("summary_not_set"));
  const currencies = state.multiCurrency ? state.currencies.map((code) => displayName(locale, "currency", code)).join(", ") : k("hint_single_currency");
  return (
    <>
      <SummaryHeadline eyebrow={k("summary_eyebrow")} value={Number.isFinite(headcount) ? n.format(headcount) : k("summary_not_set")} unit={k("summary_unit_people")}
        pill={<Pill tone={open.length === 0 ? "ok" : "warn"}>{open.length === 0 ? k("summary_pill_ready") : k("summary_pill_open", { count: open.length })}</Pill>}
        caption={tenant ?? k("summary_no_tenant")} />
      <Meter value={valid / (SEED_STEPS.length - 1)} label={k("summary_meter")} valueText={k("summary_meter_value", { done: valid, total: SEED_STEPS.length - 1 })} tone={open.length === 0 ? "ok" : undefined} />
      <div className={styles.block}>
        <Eyebrow>{k("summary_config")}</Eyebrow>
        <FactList items={[
          { id: "tenant", label: k("label_tenant"), value: tenant ?? k("summary_not_set"), tone: tenant ? undefined : "muted" },
          { id: "domain", label: k("label_domain"), value: k(`domain_${state.companyDomain}`) },
          { id: "countries", label: k("label_countries"), value: state.countries.length ? state.countries.map((code) => displayName(locale, "region", code)).join(", ") : k("summary_not_set") },
          { id: "joining", label: k("summary_joining"), value: k("summary_range", { from: date(state.joiningFrom), to: date(state.joiningTo) }) },
          { id: "history", label: k("label_history_months"), value: state.historyMonths || k("summary_not_set") },
          { id: "currency", label: k("label_currencies"), value: currencies || k("summary_not_set") },
          { id: "modules", label: k("label_modules"), value: k("summary_of", { done: state.modules.length, total: moduleCount }) },
          { id: "documents", label: k("label_documents"), value: n.format(state.documents.length) },
        ]} />
      </div>
      <div className={styles.block}>
        <Eyebrow>{k("summary_checks")}</Eyebrow>
        <CheckList items={checks} />
      </div>
    </>
  );
}

/** Final step: the dry run (preview) and the run, with the server's report. */
export function PreviewStep({ errors, busy, problem, preview, result, k, locale, onPreview, onRun }: {
  errors: readonly FieldError[];
  busy: SeedBusy;
  problem: string | null;
  preview: DemoDataReport | null;
  result: DemoDataReport | null;
  k: DemoT;
  locale: string;
  onPreview: () => void;
  onRun: () => void;
}) {
  return (
    <>
      <DialogSection id="demo-seed-preview-head" step={1} done={Boolean(preview)} title={k("action_preview")} description={k("preview_lead")}
        action={<DialogButton icon={Eye} disabled={busy !== "idle"} busy={busy === "preview"} onClick={onPreview}>{preview ? k("summary_preview_again") : k("action_preview")}</DialogButton>}>
        {errors.length > 0 && (
          <CheckList label={k("err_fix_before_preview")} items={errors.map((error) => ({ id: error.field, severity: "block", text: k(error.key, error.params) }))} />
        )}
        {problem && <InlineError message={problem} action={<DialogButton variant="ghost" onClick={preview ? onRun : onPreview}>{k("action_retry")}</DialogButton>} />}
        {busy === "preview" && <SkeletonStack shapes={["title", "line", "card"]} label={k("state_previewing")} />}
        {busy === "run" && <SkeletonStack shapes={["title", "line", "card"]} label={k("state_running")} />}
      </DialogSection>
      <DialogSection id="demo-seed-report-head" step={2} done={Boolean(result)} grow title={result ? k("summary_run_report") : k("summary_preview_report")}
        action={result ? <Pill tone="ok" icon={Play}>{k("summary_run_done")}</Pill> : null}>
        {result ? <ReportView report={result} k={k} locale={locale} headingId="demo-run-report" />
          : preview ? <ReportView report={preview} k={k} locale={locale} headingId="demo-preview-report" />
            : <p className={styles.muted}>{k("hint_preview_first")}</p>}
      </DialogSection>
    </>
  );
}
