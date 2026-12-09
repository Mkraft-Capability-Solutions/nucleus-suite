"use client";

import { useState, type FormEvent } from "react";
import { Tag, Timer } from "lucide-react";
import { Field, Input, Textarea } from "@/design/redesign/ui";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, NumberStepper, PersonChip, StatTiles, type FootStatusValue } from "@/components/ui/dialog-kit";
import { userErrorMessage } from "@/lib/errors/user-message";
import { approveOvertime, tagPayRun, type OvertimeEntry } from "./data";
import { dayLabel, hm, humanise } from "./format";
import { useAtt } from "./i18n";
import { useNotify } from "./shared";

const MINUTES_PER_HOUR = 60;
const HOUR_STEP = 0.25;
/** Minimum lengths enforced by the API. */
const MIN_REASON = 3;
const MIN_CUT_REASON = 10;
const MIN_PAY_RUN = 3;

/** Approves one overtime entry (optionally cutting the payable hours) or tags it to a pay run. */
export default function OvertimeDecision({ entry, mode, onClose, onSaved }: { entry: OvertimeEntry; mode: "approve" | "tag"; onClose: () => void; onSaved: () => void }) {
  const { t, tc, locale } = useAtt("Overtime");
  const notify = useNotify();
  const raw = entry.overtime_minutes ?? entry.overtime_minutes_raw ?? 0;
  const [reason, setReason] = useState("");
  const [payable, setPayable] = useState("");
  const [reductionReason, setReductionReason] = useState("");
  const [payRun, setPayRun] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A decimal comma is accepted as well as a point.
  const payableMinutes = payable.trim() === "" ? undefined : Math.round(Number(payable.trim().replace(",", ".")) * MINUTES_PER_HOUR);
  const reduced = payableMinutes !== undefined && payableMinutes !== raw;
  const label = entry.overtime_label || hm(raw);
  const twoDecimals = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (mode === "approve" && payableMinutes !== undefined) {
      if (!Number.isFinite(payableMinutes) || payableMinutes < 0) next.payable = t("err_payable_number");
      else if (payableMinutes > raw) next.payable = t("err_payable_max", { max: hm(raw) });
      if (reduced && reductionReason.trim().length < MIN_CUT_REASON) next.reductionReason = t("err_cut_reason", { min: MIN_CUT_REASON });
    }
    if (mode === "tag" && payRun.trim().length < MIN_PAY_RUN) next.payRun = t("err_pay_run");
    if (reason.trim().length < MIN_REASON) next.reason = t("err_reason", { min: MIN_REASON });
    setErrors(next);
    const first = (["payable", "reductionReason", "payRun", "reason"] as const).find((key) => next[key]);
    if (first) {
      document.getElementById({ payable: "ot-payable", reductionReason: "ot-reduction", payRun: "ot-run", reason: "ot-reason" }[first])?.focus();
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      if (mode === "approve") await approveOvertime(entry.id, { reason: reason.trim(), ...(reduced ? { payableMinutes, reductionReason: reductionReason.trim() } : {}) });
      else await tagPayRun(entry.id, payRun.trim(), reason.trim());
      notify.success(mode === "approve" ? t("toast_approved") : t("toast_tagged"), `${entry.employee_name} · ${dayLabel(entry.date, locale)}`);
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const payText = payableMinutes !== undefined && Number.isFinite(payableMinutes) ? hm(payableMinutes) : label;
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : mode === "approve" ? { tone: "ready", text: t("foot_approve", { amount: payText, name: entry.employee_name }) }
      : { tone: payRun.trim().length >= MIN_PAY_RUN ? "ready" : "idle", text: t("foot_tag", { amount: label, run: payRun.trim() || "…" }) };

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="overtime-title" busy={saving}>
      <DialogFrame titleId="overtime-title" title={mode === "approve" ? t("drawer_approve") : t("drawer_tag")} subtitle={dayLabel(entry.date, locale, true)}
        icon={mode === "approve" ? Timer : Tag} tone={mode === "approve" ? "ok" : "info"} onClose={onClose} closeLabel={tc("cancel")} closeDisabled={saving}
        onSubmit={(event) => void submit(event)} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{tc("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent={mode === "approve" ? "success" : "primary"} busy={saving}>{mode === "approve" ? t("approve") : t("tag_run")}</DialogButton>
          </>
        )}>
        <DialogBody>
          <PersonChip label={tc("employee")} name={entry.employee_name} meta={[entry.employee_code]} locale={locale} />
          <StatTiles items={[
            { id: "recorded", label: t("tile_recorded"), value: label, icon: Timer, tone: "info" },
            ...(entry.multiplier ? [{ id: "rate", label: t("tile_rate"), value: entry.multiplier }] : []),
            ...(mode === "approve" ? [{ id: "payable", label: t("payable_hours"), value: payText, tone: reduced ? "warn" as const : "ok" as const }] : []),
          ]} />
          <FactList items={[
            ...(entry.day_type ? [{ id: "day", label: t("fact_day_type"), value: humanise(entry.day_type) }] : []),
            ...(entry.eligibility_basis ? [{ id: "basis", label: t("fact_basis"), value: humanise(entry.eligibility_basis) }] : []),
            ...(entry.approved_by ? [{ id: "by", label: t("fact_approved_by"), value: entry.approved_by }] : []),
          ]} />
          {entry.weekly_cap_status && <Callout tone="warn">{t("weekly_cap", { status: entry.weekly_cap_status })}</Callout>}
          {mode === "approve" ? (
            <DialogSection id="ot-payable-head" step={1} done={!errors.payable} title={t("payable_hours")} description={t("payable_hint", { recorded: hm(raw) })}>
              <NumberStepper id="ot-payable" value={payable === "" ? twoDecimals.format(raw / MINUTES_PER_HOUR).replace(",", ".") : payable} onChange={setPayable}
                step={HOUR_STEP} min={0} max={raw / MINUTES_PER_HOUR} invalid={Boolean(errors.payable)} decrementLabel={t("less_hours")} incrementLabel={t("more_hours")} />
              {errors.payable && <InlineError message={errors.payable} />}
              {reduced && (
                <Field id="ot-reduction" label={t("why_cut")} required error={errors.reductionReason}>
                  <Textarea id="ot-reduction" rows={2} maxLength={200} value={reductionReason} onChange={(event) => setReductionReason(event.target.value)} />
                </Field>
              )}
            </DialogSection>
          ) : (
            <DialogSection id="ot-run-head" step={1} done={payRun.trim().length >= MIN_PAY_RUN} title={t("pay_run")}>
              <Field id="ot-run" label={t("pay_run")} required error={errors.payRun} hint={t("pay_run_hint")}>
                <Input id="ot-run" maxLength={60} value={payRun} onChange={(event) => setPayRun(event.target.value)} aria-invalid={Boolean(errors.payRun)} />
              </Field>
            </DialogSection>
          )}
          <DialogSection id="ot-reason-head" step={2} done={reason.trim().length >= MIN_REASON} title={tc("reason")} grow>
            <Field id="ot-reason" label={tc("reason")} required error={errors.reason} hint={tc("audit_hint")}>
              <Textarea id="ot-reason" rows={4} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={Boolean(errors.reason)} />
            </Field>
          </DialogSection>
          {failure && <InlineError message={failure} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
