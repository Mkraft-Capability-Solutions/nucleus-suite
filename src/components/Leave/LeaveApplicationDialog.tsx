"use client";

import { CalendarRange, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { FilledField } from "@/components/Common/FilledField";
import { AppModal } from "@/components/ui/overlay/AppOverlay";
import { useHRMS } from "@/context/HRMSContext";
import LeaveEmployeeSelect from "./LeaveEmployeeSelect";
import { FormError } from "./LeaveBits";
import styles from "./LeaveApplication.module.css";
import { DaysOverride, DurationControl, FootSummary, StepHead, WhoChip, type FootTone } from "./LeaveApplicationParts";
import { LeaveQuotePanel } from "./LeaveQuotePanel";
import { LeaveTypePicker } from "./LeaveTypePicker";
import {
  announceLeaveChanged,
  postLeave,
  todayIso,
  useLeaveResource,
  useLeaveT,
  useSubmitKey,
  type BalanceCard,
  type LeaveContext,
  type LeaveEmployee,
  type LeaveEngine,
} from "./leave-client";
import { hasBlockingIssue, upcomingHolidaysUrl, useLeaveQuote, type QuoteRequest, type UpcomingHoliday } from "./leave-quote-client";
import { CONTACT_MAX_LENGTH, DAY_STEP, MAX_REQUEST_DAYS, REASON_MAX_LENGTH, spanDays, validateLeaveApplication, type LeaveDraft, type LeaveField } from "./leave-validation";

const NS = "components.Leave.LeaveApplicationDialog";
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const ALL_TOUCHED: Readonly<Record<LeaveField, boolean>> = { employee: true, leaveType: true, startsOn: true, endsOn: true, days: true, reason: true, contact: true };
const FIELD_ORDER = Object.keys(ALL_TOUCHED) as LeaveField[];

type Draft = Omit<LeaveDraft, "days">;
type ShowToast = (title: string, message: string, tone: string) => void;

/**
 * The one leave application form (SCR apply leave). The form sits beside a live summary from GET /api/v1/leave/quote —
 * the days that count after weekly offs, holidays and the sandwich rule, the balance before and after, clashes and the
 * leave type's rules — so the person sees the outcome before submitting to POST /api/v1/leave-requests, which re-checks
 * scope, overlap and balance.
 */
export default function LeaveApplicationDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const { t } = useLeaveT();
  const close = () => {
    if (busy) return;
    if (dirty && !window.confirm(t(`${NS}.text_discard_changes`, "Discard this leave application?"))) return;
    setDirty(false);
    onClose();
  };
  return (
    <AppModal size="form" open={open} onClose={close} aria-labelledby="leave-application-title">
      {open && (
        <LeaveApplicationForm
          onCancel={close}
          onDone={() => {
            setDirty(false);
            onClose();
          }}
          busy={busy}
          setBusy={setBusy}
          setDirty={setDirty}
        />
      )}
    </AppModal>
  );
}

/** The request a draft would make, or null while it cannot be quoted (no employee, type or valid dates yet). */
function quoteRequestOf(employee: LeaveEmployee | null, draft: Draft, override: string | null): QuoteRequest | null {
  if (!employee || !draft.leaveType || !ISO.test(draft.startsOn) || !ISO.test(draft.endsOn) || draft.endsOn < draft.startsOn) return null;
  const own = override === null || override.trim() === "" ? Number.NaN : Number(override);
  const days = Number.isFinite(own) && own > 0 && own <= MAX_REQUEST_DAYS && Number.isInteger(own / DAY_STEP) ? own : null;
  return {
    employeeId: employee.id,
    leaveType: draft.leaveType,
    startsOn: draft.startsOn,
    endsOn: draft.endsOn,
    halfDaySession: draft.duration === "full" ? null : draft.duration,
    days,
  };
}

function LeaveApplicationForm({ onCancel, onDone, busy, setBusy, setDirty }: {
  onCancel: () => void;
  onDone: () => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
  setDirty: (value: boolean) => void;
}) {
  const { t, locale } = useLeaveT();
  const hrms = useHRMS() as { showToast?: ShowToast } | null;
  const failed = t(`${NS}.text_failure`, "The leave application could not be submitted.");
  const contextResource = useLeaveResource<LeaveContext>("/api/v1/leave/context", t(`${NS}.text_context_failed`, "Your leave profile could not be loaded."));
  const engine = useLeaveResource<LeaveEngine>("/api/v1/leave/engine", t(`${NS}.text_types_failed`, "Leave types could not be loaded."));
  const context = contextResource.state.status === "ready" ? contextResource.state.data : null;
  const [picked, setPicked] = useState<LeaveEmployee | null>(null);
  const employee = picked ?? context?.employee ?? null;
  const [draft, setDraft] = useState<Draft>(() => {
    const today = todayIso();
    return { leaveType: "", startsOn: today, endsOn: today, duration: "full", reason: "", contact: "" };
  });
  const [override, setOverride] = useState<string | null>(null);
  const [touched, setTouched] = useState<Partial<Record<LeaveField, boolean>>>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<LeaveField, string>>>({});
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const { keyFor, settle } = useSubmitKey();
  const balances = useLeaveResource<BalanceCard[]>(
    employee ? `/api/v1/leave/balance-cards?employeeId=${encodeURIComponent(employee.id)}` : null,
    t(`${NS}.text_balance_failed`, "Balances could not be loaded."),
  );
  const holidays = useLeaveResource<UpcomingHoliday[]>(
    employee ? upcomingHolidaysUrl(employee.id, todayIso()) : null,
    t(`${NS}.text_holidays_failed`, "Holidays could not be loaded."),
  );
  const types = engine.state.status === "ready" ? engine.state.data.leaveTypeRules : [];
  const typeName = types.find((type) => type.code === draft.leaveType)?.name ?? null;

  const { view } = useLeaveQuote(quoteRequestOf(employee, draft, override), t(`${NS}.text_quote_unavailable`, "The leave summary is not available right now."));
  const ready = view.status === "ready" ? view.quote : null;
  const pending = view.status === "loading";
  const blocked = hasBlockingIssue(view);
  const span = spanDays(draft.startsOn, draft.endsOn);
  const estimate = draft.duration === "full" ? (span !== null && span > 0 ? String(span) : "") : String(DAY_STEP);
  // The days submitted: the person's own figure, else the calendar count, else (quote unavailable) the span.
  const daysText = override ?? (ready ? String(ready.chargeableDays) : view.status === "error" ? estimate : "");
  const cardAvailable = useMemo(() => {
    if (balances.state.status !== "ready" || !draft.leaveType) return null;
    return balances.state.data.find((row) => row.leaveType === draft.leaveType)?.available ?? 0;
  }, [balances.state, draft.leaveType]);
  const reasonMandatory = ready?.policy.reasonMandatory ?? false;
  const errors = {
    // With a quote, the server decides the balance (including a policy that allows a negative balance).
    ...validateLeaveApplication({ ...draft, days: daysText }, { available: ready ? null : cardAvailable, hasEmployee: Boolean(employee), reasonMandatory }, t),
    ...serverErrors,
  };

  const touch = (field: LeaveField) => setTouched((current) => ({ ...current, [field]: true }));
  const edited = () => {
    setServerErrors({});
    setMessage("");
    setDirty(true);
  };
  const update = (patch: Partial<Draft>) => {
    setDraft((current) => {
      const next = { ...current, ...patch };
      // Moving the first day past the last drags the last day along, as range pickers do.
      if (patch.startsOn !== undefined && ISO.test(next.startsOn) && next.endsOn < next.startsOn) next.endsOn = next.startsOn;
      if (next.startsOn !== next.endsOn && next.duration !== "full") next.duration = "full";
      return next;
    });
    // A new type, span or session gets a fresh calendar count; the person's own figure applied to the old one.
    if (patch.leaveType !== undefined || patch.startsOn !== undefined || patch.endsOn !== undefined || patch.duration !== undefined) setOverride(null);
    edited();
  };
  const focusField = (field: LeaveField) => window.requestAnimationFrame(() => document.getElementById(`leave-apply-${field}`)?.focus());

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (lock.current || pending || blocked) return;
    setTouched(ALL_TOUCHED);
    const firstInvalid = FIELD_ORDER.find((field) => errors[field]);
    if (firstInvalid || !employee) {
      if (firstInvalid === "days" && override === null) setOverride(daysText);
      focusField(firstInvalid ?? "employee");
      return;
    }
    const body = {
      employeeId: employee.id,
      leaveType: draft.leaveType,
      startsOn: draft.startsOn,
      endsOn: draft.endsOn,
      days: Number(daysText),
      ...(draft.reason.trim() ? { reason: draft.reason.trim() } : {}),
      ...(draft.contact.trim() ? { contact: draft.contact.trim() } : {}),
      ...(draft.duration !== "full" ? { halfDaySession: draft.duration } : {}),
    };
    lock.current = true;
    setBusy(true);
    setMessage("");
    const result = await postLeave<{ id: string; status?: string }>("/api/v1/leave-requests", body, keyFor(body), failed);
    lock.current = false;
    setBusy(false);
    if (!result.ok) {
      setMessage(result.message);
      const mapped: Partial<Record<LeaveField, string>> = {};
      for (const detail of result.details) {
        const field = detail.field as LeaveField;
        if (field in ALL_TOUCHED) mapped[field] = result.message;
      }
      setServerErrors(mapped);
      return;
    }
    settle();
    hrms?.showToast?.(t(`${NS}.toast_submitted_title`, "Leave submitted"), t(`${NS}.toast_submitted_body`, "Your request is waiting for approval."), "success");
    announceLeaveChanged();
    onDone();
  };

  const show = (field: LeaveField) => (touched[field] || serverErrors[field] ? errors[field] : undefined);
  const foot = ((): { tone: FootTone; text: string } => {
    if (message) return { tone: "failed", text: message };
    if (!draft.leaveType) return { tone: "idle", text: t(`${NS}.text_foot_pick`, "Choose a leave type to see what this request will use.") };
    if (view.status === "idle") return { tone: "idle", text: t(`${NS}.text_foot_dates`, "Enter valid dates to see what this request will use.") };
    if (view.status === "loading") return { tone: "loading", text: t(`${NS}.text_quote_loading`, "Working out the days…") };
    if (view.status === "error") return { tone: "manual", text: t(`${NS}.text_foot_manual`, "Enter the days to debit, then submit.") };
    if (blocked) return { tone: "block", text: t(`${NS}.text_foot_blocked`, "This request cannot be submitted yet; see the summary.") };
    return {
      tone: "ready",
      text: t(`${NS}.text_foot_ready`, "{days, plural, one {# day} other {# days}} of {type} will be held until the request is decided.", { days: view.quote.requestedDays, type: typeName ?? view.quote.leaveType }),
    };
  })();
  const optional = <span className={styles.optional}>{t(`${NS}.text_optional`, "(optional)")}</span>;

  return (
    <form className={styles.shell} onSubmit={submit} noValidate>
      <header className={styles.head}>
        <span className={styles.headIcon} aria-hidden="true"><CalendarRange size={22} /></span>
        <div className={styles.headText}>
          <h2 id="leave-application-title">{t(`${NS}.text_title`, "Apply for leave")}</h2>
          <p>{t(`${NS}.text_subtitle`, "Days are reserved on submit and debited on final approval.")}</p>
        </div>
        {!context?.actsForOthers && <WhoChip employee={employee} loading={contextResource.state.status === "loading"} t={t} locale={locale} />}
        <button type="button" className={styles.close} onClick={onCancel} disabled={busy} aria-label={t(`${NS}.aria_close`, "Close")}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>

      <div className={styles.body}>
        <div className={styles.mainTop}>
          {(contextResource.state.status === "error" || engine.state.status === "error") && (
            <div className={styles.alerts}>
              {contextResource.state.status === "error" && <FormError message={contextResource.state.message} />}
              {engine.state.status === "error" && <FormError message={engine.state.message} />}
            </div>
          )}
          {context?.actsForOthers && (
            <LeaveEmployeeSelect
              id="leave-apply-employee"
              required
              label={t(`${NS}.label_employee`, "Employee")}
              value={employee}
              onChange={(next) => {
                setPicked(next);
                setOverride(null);
                edited();
              }}
              error={show("employee")}
            />
          )}
          <section className={styles.section} aria-labelledby="leave-apply-type-head">
            <StepHead id="leave-apply-type-head" step={1} done={Boolean(draft.leaveType) && !errors.leaveType}>{t(`${NS}.label_type`, "Leave type")}</StepHead>
            <LeaveTypePicker
              types={types}
              typesLoading={engine.state.status === "loading"}
              balances={employee ? balances.state : null}
              employee={employee}
              value={draft.leaveType}
              onChange={(code) => {
                update({ leaveType: code });
                touch("leaveType");
              }}
              firstId="leave-apply-leaveType"
              labelledBy="leave-apply-type-head"
              error={show("leaveType")}
              t={t}
            />
          </section>
          <section className={styles.section} aria-labelledby="leave-apply-when-head">
            <StepHead id="leave-apply-when-head" step={2} done={!errors.startsOn && !errors.endsOn}>{t(`${NS}.heading_when`, "When")}</StepHead>
            <div className={styles.whenGrid}>
              <FilledField id="leave-apply-startsOn" type="date" required label={t(`${NS}.label_from`, "From")} value={draft.startsOn} error={show("startsOn")}
                onChange={(event) => update({ startsOn: event.target.value })} onBlur={() => touch("startsOn")} />
              <FilledField id="leave-apply-endsOn" type="date" required label={t(`${NS}.label_to`, "To")} min={draft.startsOn} value={draft.endsOn} error={show("endsOn")}
                onChange={(event) => update({ endsOn: event.target.value })} onBlur={() => touch("endsOn")} />
              <DurationControl value={draft.duration} onChange={(duration) => update({ duration })} singleDay={draft.startsOn === draft.endsOn} allowHalfDay={ready?.policy.allowHalfDay ?? true} t={t} />
            </div>
          </section>
        </div>

        <aside className={styles.side} aria-label={t(`${NS}.text_summary`, "Leave summary")}>
          <div className={styles.sideInner}>
            <LeaveQuotePanel view={view} typeName={typeName} holidays={employee ? holidays.state : null} t={t} locale={locale}>
              <DaysOverride
                open={override !== null || view.status === "error"}
                value={daysText}
                canReset={override !== null && view.status !== "error"}
                error={show("days")}
                onOpen={() => setOverride(daysText)}
                onChange={(value) => {
                  setOverride(value);
                  touch("days");
                  edited();
                }}
                onReset={() => setOverride(null)}
                t={t}
              />
            </LeaveQuotePanel>
          </div>
        </aside>

        <div className={styles.mainBottom}>
          <section className={styles.section} aria-labelledby="leave-apply-details-head">
            <StepHead id="leave-apply-details-head" step={3} done={draft.reason.trim() !== "" && !errors.reason && !errors.contact}>{t(`${NS}.heading_details`, "Details")}</StepHead>
            <div className={styles.detailsGrid}>
              <FilledField as="textarea" id="leave-apply-reason" className={styles.reason} required={reasonMandatory} maxLength={REASON_MAX_LENGTH} rows={1} value={draft.reason} error={show("reason")}
                onChange={(event) => update({ reason: event.target.value })} onBlur={() => touch("reason")}
                label={reasonMandatory ? t(`${NS}.label_reason`, "Reason") : <>{t(`${NS}.label_reason`, "Reason")} {optional}</>}
                hint={t(`${NS}.text_reason_count`, "{count}/{max}", { count: draft.reason.length, max: REASON_MAX_LENGTH })} />
              <FilledField id="leave-apply-contact" type="text" autoComplete="tel" maxLength={CONTACT_MAX_LENGTH} value={draft.contact} error={show("contact")}
                onChange={(event) => update({ contact: event.target.value })} onBlur={() => touch("contact")}
                label={<>{t(`${NS}.label_contact`, "Contact while away")} {optional}</>}
                hint={t(`${NS}.text_contact_hint`, "A phone number or email for anything urgent.")} />
            </div>
          </section>
        </div>
      </div>

      <footer className={styles.foot}>
        <FootSummary tone={foot.tone} text={foot.text} />
        <div className={styles.footActions}>
          <button type="button" className={styles.secondary} onClick={onCancel} disabled={busy}>{t(`${NS}.button_cancel`, "Cancel")}</button>
          <button data-intent="success" type="submit" className={styles.primary} disabled={busy || !employee || pending || blocked} aria-busy={busy}>
            {busy ? t(`${NS}.button_submitting`, "Submitting…") : t(`${NS}.button_submit`, "Submit for approval")}
          </button>
        </div>
      </footer>
    </form>
  );
}
