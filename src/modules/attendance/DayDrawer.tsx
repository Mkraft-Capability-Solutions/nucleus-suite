"use client";

import { missingText } from "@/lib/display/missing";
import { useState } from "react";
import { CalendarDays, CheckCircle2, Lock, LockOpen, RefreshCw, UserCheck } from "lucide-react";
import {
  Callout, CheckList, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, Pill, SkeletonStack, StatTiles, Timeline,
} from "@/components/ui/dialog-kit";
import { userErrorMessage } from "@/lib/errors/user-message";
import { recomputeDay, transitionDay, useDayTrace, type AttendanceDay } from "./data";
import { dayKind, dayLabel, hm } from "./format";
import { useAtt } from "./i18n";
import { useNotify } from "./shared";

type Pending = "approve" | "recompute" | "lock" | "reopen" | null;
const KIND_TONE = { present: "ok", half_day: "warn", absent: "danger", leave: "info", holiday: "info", weekly_off: "neutral", pending: "warn", other: "neutral" } as const;

/** One day: figures, how the engine computed it, and the time-office actions (approve, recompute, lock, reopen). */
export function DayDrawer({ day, canDecide, canRequest, onClose, onChanged, onRequestRegularisation }: {
  day: AttendanceDay;
  canDecide: boolean;
  canRequest: boolean;
  onClose: () => void;
  /** Called after a change; the parent reloads the month and passes the fresh day back in. */
  onChanged: () => void;
  onRequestRegularisation?: (date: string) => void;
}) {
  const { t, tc, locale } = useAtt("Month");
  const notify = useNotify();
  const trace = useDayTrace(day.id);
  const [busy, setBusy] = useState<Pending>(null);
  const [confirm, setConfirm] = useState<"lock" | "reopen" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kind = dayKind(day.status);
  const date = day.work_date.slice(0, 10);
  const computed = trace.data?.trace ?? null;
  const drift = computed ? Math.abs((computed.productiveMinutes ?? 0) - (day.productive_minutes ?? 0)) : 0;

  async function run(action: Exclude<Pending, null>) {
    setBusy(action);
    setError(null);
    try {
      if (action === "recompute") await recomputeDay(day.id);
      else await transitionDay(day.id, action);
      notify.success(t(`toast_${action}`), t("toast_updated_body", { date: dayLabel(date, locale, true) }));
      void trace.mutate();
      onChanged();
    } catch (cause) {
      setError(userErrorMessage(cause));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  }

  const canFix = canRequest && onRequestRegularisation && !day.locked;
  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="day-title" busy={busy !== null}>
      <DialogFrame as="div" titleId="day-title" title={dayLabel(date, locale, true)} subtitle={day.assigned_shift ? t("shift_label", { shift: day.assigned_shift }) : undefined}
        icon={CalendarDays} tone={KIND_TONE[kind]} onClose={onClose} closeLabel={tc("close")} closeDisabled={busy !== null}
        headerExtra={<>{<Pill tone={KIND_TONE[kind]}>{tc(`day_${kind}`)}</Pill>}{day.locked && <Pill icon={Lock}>{t("locked_payroll")}</Pill>}</>}
        status={error ? { tone: "failed", text: error } : day.locked ? { tone: "idle", text: t("locked_note") } : null}
        actions={(
          <>
            {canFix && <DialogButton icon={UserCheck} onClick={() => onRequestRegularisation(date)}>{t("request_correction")}</DialogButton>}
            {canDecide && !day.locked && <DialogButton icon={RefreshCw} busy={busy === "recompute"} disabled={busy !== null} onClick={() => void run("recompute")}>{t("recompute")}</DialogButton>}
            {canDecide && !day.locked && <DialogButton icon={Lock} disabled={busy !== null} onClick={() => setConfirm("lock")}>{t("lock")}</DialogButton>}
            {canDecide && day.locked && <DialogButton icon={LockOpen} disabled={busy !== null} onClick={() => setConfirm("reopen")}>{t("reopen")}</DialogButton>}
            {canDecide && !day.locked && kind === "pending" && <DialogButton variant="primary" intent="success" icon={CheckCircle2} busy={busy === "approve"} disabled={busy !== null} onClick={() => void run("approve")}>{t("approve")}</DialogButton>}
            {!canDecide && !canFix && <DialogButton onClick={onClose}>{tc("close")}</DialogButton>}
          </>
        )}>
        <DialogBody>
          <DialogSection id="day-figures" icon={CalendarDays} title={t("time_recorded")}>
            <StatTiles items={[
              { id: "span", label: t("span"), value: hm(day.gross_span_minutes), note: t("span_note") },
              { id: "worked", label: t("worked"), value: hm(day.productive_minutes), note: t("worked_note"), tone: "ok" },
              { id: "breaks", label: t("breaks"), value: hm(day.break_minutes) },
              { id: "ot", label: t("overtime"), value: hm(day.payable_ot_minutes), note: t("s_payable"), tone: "info" },
            ]} />
          </DialogSection>
          <DialogSection id="day-trace" icon={RefreshCw} title={t("how_calc")}>
            {trace.error ? <InlineError message={userErrorMessage(trace.error)} action={<DialogButton variant="ghost" onClick={() => void trace.mutate()}>{tc("retry")}</DialogButton>} />
              : !trace.data ? <SkeletonStack shapes={["line", "line", "block"]} label={tc("loading")} />
                : !computed ? <Callout tone="info">{t("trace_none")}</Callout>
                  : (
                    <>
                      <FactList items={[
                        { id: "punches", label: t("punches_used"), value: new Intl.NumberFormat(locale).format(computed.evidencePunches) },
                        { id: "shift", label: t("shift_length"), value: hm(computed.shiftMinutes) },
                        { id: "span", label: t("span_re"), value: hm(computed.grossSpanMinutes) },
                        { id: "worked", label: t("worked_re"), value: hm(computed.productiveMinutes) },
                        { id: "gate", label: t("gate_credit"), value: computed.gatePassMinutes ? hm(computed.gatePassMinutes) : t("none") },
                        { id: "ot", label: t("ot_re"), value: hm(computed.overtimeMinutes) },
                        { id: "status", label: t("status_rules"), value: trace.data.day.computedStatus ? tc(`day_${dayKind(trace.data.day.computedStatus)}`) : missingText(locale) },
                      ]} />
                      {computed.breaks.length > 0 && (
                        <Timeline label={t("breaks")} items={computed.breaks.map((entry) => ({ id: `${entry.from}-${entry.to}`, title: `${entry.from} – ${entry.to}`, meta: hm(entry.minutes), state: "done" as const }))} />
                      )}
                      {drift > 0 && !day.locked && <CheckList items={[{ id: "drift", severity: "warn", text: t(canDecide ? "drift_recompute" : "drift", { diff: hm(drift) }) }]} />}
                    </>
                  )}
          </DialogSection>
        </DialogBody>
      </DialogFrame>

      <KitDialog archetype="confirm" open={confirm !== null} onClose={() => setConfirm(null)} labelledBy="day-confirm-title" busy={busy !== null}>
        <DialogFrame as="div" titleId="day-confirm-title" title={confirm === "lock" ? t("confirm_lock_title") : t("confirm_reopen_title")} icon={confirm === "lock" ? Lock : LockOpen}
          tone={confirm === "reopen" ? "danger" : "warn"} onClose={() => setConfirm(null)} closeLabel={tc("cancel")} closeDisabled={busy !== null}
          status={{ tone: "warn", text: dayLabel(date, locale, true) }}
          actions={(
            <>
              <DialogButton onClick={() => setConfirm(null)} disabled={busy !== null}>{tc("cancel")}</DialogButton>
              <DialogButton variant="primary" intent={confirm === "reopen" ? "danger" : "warning"} busy={busy === "lock" || busy === "reopen"} onClick={() => confirm && void run(confirm)}>
                {confirm === "lock" ? t("confirm_lock_label") : t("confirm_reopen_label")}
              </DialogButton>
            </>
          )}>
          <DialogBody>
            <Callout tone={confirm === "reopen" ? "danger" : "warn"}>{confirm === "lock" ? t("confirm_lock_body") : t("confirm_reopen_body")}</Callout>
          </DialogBody>
        </DialogFrame>
      </KitDialog>
    </KitDialog>
  );
}
