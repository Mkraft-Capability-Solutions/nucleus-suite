"use client";

import { useMemo, useState, type FormEvent } from "react";
import { FilledField } from "@/components/Common/FilledField";
import { Ban, Megaphone, Send } from "lucide-react";
import { Callout, CheckList, DialogButton, DialogGrid, DialogSection, Eyebrow, FactList, GridFull, InlineError, Pill } from "@/components/ui/dialog-kit";
import { ApiError, errorMessage, useSubmitKey, type Translate } from "../../workspaceHttp";
import { useTranslation } from "@/context/I18nContext";
import Dialog from "./Dialog";
import { IM_NS, LIMITS, type InternalJob, type InternalJobBoard } from "./types";
import { BOARD_URL, postJson } from "./useInternalJobs";

type OpenProps = { t: Translate; postable: InternalJobBoard["postable"]; today: string; onClose: () => void; onPosted: (code: string, closesOn: string) => void };

type Form = { requisitionId: string; opensOn: string; closesOn: string; targetLocation: string; summary: string; minTenureMonths: string; minLastRating: string; managerNoticeDays: string };

const WHOLE = /^\d+$/;
const DECIMAL = /^\d+(\.\d+)?$/;

function optionalNumber(value: string): number | null {
  return value.trim() === "" ? null : Number(value.trim());
}

/** Client mirror of postingCommandSchema (ijp-rules.ts) for inline feedback; the server stays authoritative. */
function validate(form: Form, t: Translate): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.requisitionId) errors.requisitionId = t(`${IM_NS}.requisition_error`, "Choose the approved requisition.");
  if (!form.opensOn) errors.opensOn = t(`${IM_NS}.date_error`, "Enter a date.");
  if (!form.closesOn) errors.closesOn = t(`${IM_NS}.date_error`, "Enter a date.");
  else if (form.opensOn && form.closesOn < form.opensOn) errors.closesOn = t(`${IM_NS}.window_error`, "The window must close on or after it opens.");
  if (!form.targetLocation.trim()) errors.targetLocation = t(`${IM_NS}.location_error`, "Enter the work location.");
  const tenure = form.minTenureMonths.trim();
  if (tenure && (!WHOLE.test(tenure) || Number(tenure) > LIMITS.tenureMonthsMax)) errors.minTenureMonths = t(`${IM_NS}.number_error`, "Enter a whole number from 0 to {max}.", { max: LIMITS.tenureMonthsMax });
  const notice = form.managerNoticeDays.trim();
  if (notice && (!WHOLE.test(notice) || Number(notice) > LIMITS.noticeDaysMax)) errors.managerNoticeDays = t(`${IM_NS}.number_error`, "Enter a whole number from 0 to {max}.", { max: LIMITS.noticeDaysMax });
  const rating = form.minLastRating.trim();
  if (rating && (!DECIMAL.test(rating) || Number(rating) > LIMITS.ratingMax)) errors.minLastRating = t(`${IM_NS}.rating_error`, "Enter a rating from 0 to {max}.", { max: LIMITS.ratingMax });
  return errors;
}

/** Opens an approved requisition to internal applicants with its window and eligibility rules (POST /api/v1/internal-jobs). */
export function OpenPostingModal({ t, postable, today, onClose, onPosted }: OpenProps) {
  const { locale } = useTranslation();
  const first = postable[0];
  const [form, setForm] = useState<Form>({ requisitionId: first?.requisitionId ?? "", opensOn: today, closesOn: "", targetLocation: first?.suggestedLocation ?? "", summary: "", minTenureMonths: "", minLastRating: "", managerNoticeDays: "" });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const key = useSubmitKey();
  const errors = useMemo(() => ({ ...validate(form, t), ...serverErrors }), [form, t, serverErrors]);
  const shown = touched ? errors : serverErrors;

  const update = (field: keyof Form, value: string) => {
    setForm((current) => {
      const next = { ...current, [field]: value };
      if (field === "requisitionId") {
        const chosen = postable.find((row) => row.requisitionId === value);
        if (chosen?.suggestedLocation && !current.targetLocation.trim()) next.targetLocation = chosen.suggestedLocation;
      }
      return next;
    });
    setServerErrors({});
    setFormError(null);
    key.reset();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (busy || Object.keys(validate(form, t)).length > 0) return;
    setBusy(true);
    try {
      await postJson(BOARD_URL, {
        action: "open",
        requisitionId: form.requisitionId,
        opensOn: form.opensOn,
        closesOn: form.closesOn,
        targetLocation: form.targetLocation.trim(),
        summary: form.summary.trim() || undefined,
        eligibility: { minTenureMonths: optionalNumber(form.minTenureMonths), minLastRating: optionalNumber(form.minLastRating), managerNoticeDays: optionalNumber(form.managerNoticeDays) },
      }, key.current(), t(`${IM_NS}.action_failed`, "The action could not be completed."));
      key.reset();
      onPosted(postable.find((row) => row.requisitionId === form.requisitionId)?.code ?? "", form.closesOn);
    } catch (caught) {
      setFormError(errorMessage(caught, t(`${IM_NS}.action_failed`, "The action could not be completed.")));
      if (caught instanceof ApiError) setServerErrors(caught.fields);
    } finally {
      setBusy(false);
    }
  };

  const optional = t(`${IM_NS}.optional`, "(optional)");
  const chosen = postable.find((row) => row.requisitionId === form.requisitionId);
  const pending = t(`${IM_NS}.not_entered`, "Not entered yet");
  const date = (iso: string) => (iso ? new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium" }).format(new Date(`${iso}T00:00:00`)) : pending);
  const rules = [
    { id: "tenure", on: form.minTenureMonths.trim() !== "", text: t(`${IM_NS}.aside_tenure`, "At least {n} months of service", { n: form.minTenureMonths.trim() || "0" }) },
    { id: "rating", on: form.minLastRating.trim() !== "", text: t(`${IM_NS}.aside_rating`, "Last rating of at least {n}", { n: form.minLastRating.trim() || "0" }) },
    { id: "notice", on: form.managerNoticeDays.trim() !== "", text: form.managerNoticeDays.trim() ? t(`${IM_NS}.aside_notice`, "Manager is cleared after {n} days without acknowledgement", { n: form.managerNoticeDays.trim() }) : t(`${IM_NS}.notice_blank_hint`, "Leave blank to require the manager's acknowledgement.") },
  ];
  const blocked = postable.length === 0;
  const aside = (
    <>
      <Eyebrow>{t(`${IM_NS}.aside_preview`, "What employees will see")}</Eyebrow>
      <p><strong>{chosen ? [chosen.title, chosen.department].filter(Boolean).join(" · ") : pending}</strong></p>
      <FactList items={[
        { id: "window", label: t(`${IM_NS}.aside_window`, "Application window"), value: `${date(form.opensOn)} – ${date(form.closesOn)}` },
        { id: "location", label: t(`${IM_NS}.target_location`, "Work location"), value: form.targetLocation.trim() || pending },
      ]} />
      {form.summary.trim() && <Callout tone="info">{form.summary.trim()}</Callout>}
      <Eyebrow>{t(`${IM_NS}.aside_rules`, "Eligibility rules")}</Eyebrow>
      <CheckList items={[
        { id: "active", severity: "ok", text: t(`${IM_NS}.rule_active`, "Active employment") },
        { id: "window", severity: "ok", text: t(`${IM_NS}.rule_window`, "Within the application window") },
        ...rules.map((rule) => ({ id: rule.id, severity: rule.on ? "ok" as const : "info" as const, text: rule.text })),
      ]} />
    </>
  );
  return (
    <Dialog id="ijp-post" archetype="form" icon={Megaphone} hue={3} title={t(`${IM_NS}.post_title`, "Post a requisition internally")} subtitle={t(`${IM_NS}.post_subtitle`, "Open an approved requisition to internal applicants.")}
      closeLabel={t(`${IM_NS}.close`, "Close")} busy={busy} onClose={onClose} onSubmit={submit} aside={aside} asideLabel={t(`${IM_NS}.aside_preview`, "What employees will see")}
      status={formError ? { tone: "failed", text: formError } : blocked ? { tone: "block", text: t(`${IM_NS}.no_postable`, "No approved requisition is available to post internally.") }
        : { tone: "ready", text: t(`${IM_NS}.post_foot`, "Publishing opens the posting to eligible employees until {date}.", { date: date(form.closesOn) }) }}
      actions={(
        <>
          <DialogButton onClick={onClose} disabled={busy}>{t("common.cancel", "Cancel")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent="success" icon={Send} busy={busy} disabled={blocked}>{busy ? t(`${IM_NS}.submitting`, "Submitting…") : t(`${IM_NS}.publish`, "Publish")}</DialogButton>
        </>
      )}>
      {formError && <InlineError message={formError} />}
      <DialogSection id="ijp-post-req" step={1} done={!shown.requisitionId && Boolean(form.requisitionId)} title={t(`${IM_NS}.requisition`, "Approved requisition")}>
        <FilledField as="select" id="ijp-req" required label={t(`${IM_NS}.requisition`, "Approved requisition")} value={form.requisitionId} error={shown.requisitionId} onChange={(event) => update("requisitionId", event.target.value)}>
          {postable.length === 0 && <option value="">{t(`${IM_NS}.none_available`, "None available")}</option>}
          {postable.map((row) => <option key={row.requisitionId} value={row.requisitionId}>{[row.title, row.department, row.code].filter(Boolean).join(" · ")}</option>)}
        </FilledField>
      </DialogSection>
      <DialogSection id="ijp-post-when" step={2} done={Boolean(form.opensOn && form.closesOn && form.targetLocation.trim()) && !shown.closesOn} title={t(`${IM_NS}.aside_window`, "Application window")}>
        <DialogGrid columns={2}>
          <FilledField id="ijp-opens" type="date" required label={t(`${IM_NS}.opens_field`, "Applications open")} value={form.opensOn} error={shown.opensOn} onChange={(event) => update("opensOn", event.target.value)} />
          <FilledField id="ijp-closes" type="date" required label={t(`${IM_NS}.closes_field`, "Applications close")} value={form.closesOn} min={form.opensOn || undefined} error={shown.closesOn} onChange={(event) => update("closesOn", event.target.value)} />
          <GridFull>
            <FilledField id="ijp-location" required label={t(`${IM_NS}.target_location`, "Work location")} value={form.targetLocation} maxLength={LIMITS.locationMax} error={shown.targetLocation} onChange={(event) => update("targetLocation", event.target.value)} />
          </GridFull>
          <GridFull>
            <FilledField as="textarea" id="ijp-summary" rows={3} label={t(`${IM_NS}.summary`, "Summary for employees")} hint={optional} value={form.summary} maxLength={LIMITS.summaryMax} onChange={(event) => update("summary", event.target.value)} />
          </GridFull>
        </DialogGrid>
      </DialogSection>
      <DialogSection id="ijp-post-rules" step={3} done={!shown.minTenureMonths && !shown.minLastRating && !shown.managerNoticeDays} title={t(`${IM_NS}.aside_rules`, "Eligibility rules")}>
        <DialogGrid columns={3}>
          <FilledField id="ijp-tenure" type="number" inputMode="numeric" min={0} max={LIMITS.tenureMonthsMax} step={1} label={t(`${IM_NS}.min_tenure`, "Minimum service (months)")}
            hint={t(`${IM_NS}.rule_blank_hint`, "Leave blank to not apply this rule.")} value={form.minTenureMonths} error={shown.minTenureMonths} onChange={(event) => update("minTenureMonths", event.target.value)} />
          <FilledField id="ijp-rating" type="number" inputMode="decimal" min={0} max={LIMITS.ratingMax} step={0.5} label={t(`${IM_NS}.min_rating`, "Minimum last rating")}
            hint={t(`${IM_NS}.rule_blank_hint`, "Leave blank to not apply this rule.")} value={form.minLastRating} error={shown.minLastRating} onChange={(event) => update("minLastRating", event.target.value)} />
          <FilledField id="ijp-notice" type="number" inputMode="numeric" min={0} max={LIMITS.noticeDaysMax} step={1} label={t(`${IM_NS}.notice_days`, "Manager notice window (days)")}
            hint={t(`${IM_NS}.notice_blank_hint`, "Leave blank to require the manager's acknowledgement.")} value={form.managerNoticeDays} error={shown.managerNoticeDays} onChange={(event) => update("managerNoticeDays", event.target.value)} />
        </DialogGrid>
      </DialogSection>
    </Dialog>
  );
}

type CloseProps = { t: Translate; job: InternalJob; onClose: () => void; onClosed: (code: string) => void };

/** Closes an open internal posting with a reason (POST /api/v1/internal-jobs, action "close"). */
export function ClosePostingModal({ t, job, onClose, onClosed }: CloseProps) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const key = useSubmitKey();
  const invalid = reason.trim().length < LIMITS.reasonMin;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (busy || invalid) return;
    setBusy(true);
    try {
      await postJson(BOARD_URL, { action: "close", requisitionId: job.requisitionId, reason: reason.trim() }, key.current(), t(`${IM_NS}.action_failed`, "The action could not be completed."));
      key.reset();
      onClosed(job.code ?? "");
    } catch (caught) {
      setFormError(errorMessage(caught, t(`${IM_NS}.action_failed`, "The action could not be completed.")));
    } finally {
      setBusy(false);
    }
  };

  const role = job.designation ?? job.title ?? "";
  return (
    <Dialog id="ijp-close" archetype="confirm" icon={Ban} tone="danger" title={t(`${IM_NS}.close_title`, "Close internal posting")} subtitle={[role, job.department].filter(Boolean).join(" · ") || undefined}
      headerExtra={job.applicantCount !== null ? <Pill tone="neutral">{t(`${IM_NS}.applicants`, "{count, plural, one {# applicant} other {# applicants}}", { count: job.applicantCount })}</Pill> : undefined}
      closeLabel={t(`${IM_NS}.close`, "Close")} busy={busy} onClose={onClose} onSubmit={submit}
      status={formError ? { tone: "failed", text: formError } : { tone: "warn", text: t(`${IM_NS}.close_foot`, "Employees can no longer apply once the posting is closed.") }}
      actions={(
        <>
          <DialogButton onClick={onClose} disabled={busy}>{t("common.cancel", "Cancel")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent="danger" icon={Ban} busy={busy}>{busy ? t(`${IM_NS}.submitting`, "Submitting…") : t(`${IM_NS}.close_posting`, "Close posting")}</DialogButton>
        </>
      )}>
      {formError && <InlineError message={formError} />}
      <Callout tone="danger">{t(`${IM_NS}.close_foot`, "Employees can no longer apply once the posting is closed.")}</Callout>
      <FilledField as="textarea" id="ijp-close-reason" rows={3} required label={t(`${IM_NS}.reason`, "Reason")} value={reason} maxLength={LIMITS.noteMax}
        error={touched && invalid ? t(`${IM_NS}.reason_error`, "Give a reason of at least {min} characters.", { min: LIMITS.reasonMin }) : undefined}
        onChange={(event) => { setReason(event.target.value); key.reset(); }} onBlur={() => setTouched(true)} />
    </Dialog>
  );
}
