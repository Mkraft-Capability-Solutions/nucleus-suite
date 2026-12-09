"use client";

import { useState, type FormEvent } from "react";
import { CalendarClock, CheckCircle2, LogIn, LogOut, RotateCw, UserX } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  CheckList, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, GridFull, InlineError, KitDialog, SummaryHeadline,
  type CheckItem, type DialogTone, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { VISIT_OUTCOMES, type FieldVisit, type VisitOutcome } from "@/lib/field-visits/visits";
import { REASON_MIN } from "@/lib/validations/field-visits";
import popup from "../../attendance/AttendancePopups.module.css";
import { sendJson, useSubmitKey } from "../../workspaceHttp";
import { formatDuration, formatTime, type Text } from "../format";
import { OUTCOME_KEY } from "./model";
import { useGeolocation } from "./useGeolocation";
import { LocationCard, VisitFacts, failureText, minutesSince, useNow } from "./VisitParts";

export { ReasonDialog } from "./VisitReasonDialog";

type Done = (visit: FieldVisit) => void;
const ELAPSED_TICK_MS = 30_000;
const OUTCOME_LOOK: Record<VisitOutcome, { icon: typeof CheckCircle2; tone: DialogTone }> = {
  completed: { icon: CheckCircle2, tone: "ok" }, follow_up: { icon: RotateCw, tone: "warn" }, rescheduled: { icon: CalendarClock, tone: "info" }, not_met: { icon: UserX, tone: "danger" },
};

/** Check in at a client site (form popup): client, site, purpose and the device location are required. */
export function CheckInDialog({ tx, locale, onClose, onDone }: { tx: Text; locale: string; onClose: () => void; onDone: Done }) {
  const [form, setForm] = useState({ clientName: "", siteName: "", siteAddress: "", purpose: "", notes: "" });
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const geo = useGeolocation();
  const submitKey = useSubmitKey();
  const errors = {
    clientName: form.clientName.trim().length < 2 ? tx("client_required") : undefined,
    siteName: form.siteName.trim().length < 2 ? tx("site_required") : undefined,
    purpose: form.purpose.trim().length < REASON_MIN ? tx("purpose_required") : undefined,
  };
  const located = geo.state.status === "ready";
  const valid = !errors.clientName && !errors.siteName && !errors.purpose && located;
  const set = (field: keyof typeof form) => (value: string) => { submitKey.reset(); setForm((current) => ({ ...current, [field]: value })); };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    const first = (["clientName", "siteName", "purpose"] as const).find((field) => errors[field]);
    if (first) {
      document.getElementById({ clientName: "field-client", siteName: "field-site", purpose: "field-purpose" }[first])?.focus();
      return;
    }
    if (!valid || busy || geo.state.status !== "ready") return;
    setBusy(true);
    setFailure(null);
    try {
      const body = {
        clientName: form.clientName.trim(), siteName: form.siteName.trim(), purpose: form.purpose.trim(),
        ...(form.siteAddress.trim() ? { siteAddress: form.siteAddress.trim() } : {}), ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
        geo: geo.state.point,
      };
      const visit = await sendJson<FieldVisit>("/api/v1/field-visits", { method: "POST", body, idempotencyKey: submitKey.current() }, tx("action_failed"));
      submitKey.reset();
      onDone(visit);
    } catch (error) {
      setFailure(failureText(error, tx));
    } finally {
      setBusy(false);
    }
  };

  const checks: CheckItem[] = [errors.clientName, errors.siteName, errors.purpose].flatMap((text, index) => (text ? [{ id: `field-${index}`, severity: "block" as const, text }] : []));
  if (!located) checks.push({ id: "location", severity: touched ? "block" : "info", text: tx("location_required") });
  if (checks.length === 0) checks.push({ id: "ready", severity: "ok", text: tx("check_in_ready") });
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : valid ? { tone: "ready", text: tx("check_in_foot_ready", { site: form.siteName.trim() }) }
      : { tone: touched ? "block" : "idle", text: tx("check_in_foot_idle") };

  return (
    <KitDialog archetype="form" open onClose={onClose} busy={busy} labelledBy="field-check-in-title">
      <DialogFrame titleId="field-check-in-title" title={tx("check_in")} subtitle={tx("check_in_subtitle")} icon={LogIn} tone="info"
        onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tx("dismiss")} closeDisabled={busy} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tx("dismiss")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={LogIn} busy={busy} disabled={touched && !valid}>{tx("check_in")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={tx("visit_summary")} aside={(
          <>
            <SummaryHeadline eyebrow={tx("visit_summary")} value={form.siteName.trim() || tx("new_visit")} caption={form.clientName.trim() || undefined} />
            <LocationCard tx={tx} locale={locale} state={geo.state} onCapture={geo.capture} showError={touched} />
            <CheckList items={checks} label={tx("checks")} />
          </>
        )}>
          {failure ? <InlineError message={failure} /> : null}
          <DialogSection id="field-where-head" step={1} done={!errors.clientName && !errors.siteName} title={tx("where")}>
            <DialogGrid columns={2}>
              <FilledField id="field-client" label={tx("client")} required maxLength={160} value={form.clientName} onChange={(event) => set("clientName")(event.target.value)} error={touched ? errors.clientName : undefined} />
              <FilledField id="field-site" label={tx("site")} required maxLength={160} value={form.siteName} onChange={(event) => set("siteName")(event.target.value)} error={touched ? errors.siteName : undefined} />
              <GridFull>
                <FilledField id="field-address" label={tx("site_address")} hint={tx("optional")} maxLength={300} value={form.siteAddress} onChange={(event) => set("siteAddress")(event.target.value)} />
              </GridFull>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="field-purpose-head" step={2} done={!errors.purpose} title={tx("purpose")}>
            <FilledField id="field-purpose" label={tx("purpose")} required maxLength={300} value={form.purpose} onChange={(event) => set("purpose")(event.target.value)} error={touched ? errors.purpose : undefined} />
          </DialogSection>
          <DialogSection id="field-notes-head" step={3} done={form.notes.trim() !== ""} title={tx("notes")} grow>
            <FilledField as="textarea" id="field-notes" className={popup.grow} label={tx("notes")} hint={tx("optional")} rows={2} maxLength={1000} value={form.notes} onChange={(event) => set("notes")(event.target.value)} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

/** Check out of the open visit (form popup) with the outcome and the device location. */
export function CheckOutDialog({ tx, locale, visit, onClose, onDone }: { tx: Text; locale: string; visit: FieldVisit; onClose: () => void; onDone: Done }) {
  const [outcome, setOutcome] = useState<VisitOutcome>("completed");
  const [notes, setNotes] = useState(visit.notes ?? "");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const geo = useGeolocation();
  const submitKey = useSubmitKey();
  const elapsed = minutesSince(visit.checkInAt, useNow(ELAPSED_TICK_MS));
  const located = geo.state.status === "ready";

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (busy || geo.state.status !== "ready") return;
    setBusy(true);
    setFailure(null);
    try {
      const body = { version: visit.version, outcome, ...(notes.trim() ? { notes: notes.trim() } : {}), geo: geo.state.point };
      const result = await sendJson<FieldVisit>(`/api/v1/field-visits/${encodeURIComponent(visit.id)}/check-out`, { method: "POST", body, idempotencyKey: submitKey.current() }, tx("action_failed"));
      submitKey.reset();
      onDone(result);
    } catch (error) {
      setFailure(failureText(error, tx));
    } finally {
      setBusy(false);
    }
  };

  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : located ? { tone: "ready", text: tx("check_out_foot_ready", { site: visit.siteName, outcome: tx(OUTCOME_KEY[outcome]) }) }
      : { tone: touched ? "block" : "idle", text: tx("location_required") };

  return (
    <KitDialog archetype="form" open onClose={onClose} busy={busy} labelledBy="field-check-out-title">
      <DialogFrame titleId="field-check-out-title" title={tx("check_out")} subtitle={tx("check_out_subtitle", { client: visit.clientName, site: visit.siteName })} icon={LogOut} tone="ok"
        onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tx("dismiss")} closeDisabled={busy} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tx("dismiss")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={LogOut} busy={busy} disabled={touched && !located}>{tx("check_out")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={tx("visit_summary")} aside={(
          <>
            <SummaryHeadline eyebrow={tx("kpi_on_site")} value={elapsed === null ? tx("in_progress") : formatDuration(locale, elapsed)}
              caption={tx("open_since", { time: formatTime(locale, visit.checkInAt) ?? visit.checkInAt })} />
            <VisitFacts tx={tx} locale={locale} visit={visit} />
            <LocationCard tx={tx} locale={locale} state={geo.state} onCapture={geo.capture} showError={touched} />
          </>
        )}>
          {failure ? <InlineError message={failure} /> : null}
          <DialogSection id="field-outcome-head" step={1} done title={tx("outcome")}>
            <ChoiceCards<VisitOutcome> name="field-outcome" labelledBy="field-outcome-head" firstId="field-outcome" value={outcome}
              onChange={(value) => { submitKey.reset(); setOutcome(value); }}
              options={VISIT_OUTCOMES.map((value) => ({ value, label: tx(OUTCOME_KEY[value]), icon: OUTCOME_LOOK[value].icon, tone: OUTCOME_LOOK[value].tone }))} />
          </DialogSection>
          <DialogSection id="field-checkout-notes-head" step={2} done={notes.trim() !== ""} title={tx("notes")} grow>
            <FilledField as="textarea" id="field-checkout-notes" className={popup.grow} label={tx("notes")} hint={tx("optional")} rows={2} maxLength={1000} value={notes}
              onChange={(event) => { submitKey.reset(); setNotes(event.target.value); }} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
