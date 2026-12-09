"use client";

import { Fingerprint, Hourglass, History, LogIn, LogOut, MoveHorizontal, RefreshCw, Timer, UserRound } from "lucide-react";
import {
  DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, InlineError, KitDialog, PersonChip, SkeletonStack, StatTiles, Timeline, type TimelineEntry,
} from "@/components/ui/dialog-kit";
import { formatMinutes, type DayDetail, type LedgerRow } from "./attendanceApi";
import { useResource } from "./useResource";
import { formatDate, type Tr } from "./useAttendanceText";

type Punch = DayDetail["punches"][number];

function punchEntry(tr: Tr, punch: Punch, rowDate: string | null): TimelineEntry {
  const direction = punch.direction === "in" ? tr("text_punch_in_event", "IN") : punch.direction === "out" ? tr("text_punch_out_event", "OUT") : tr("text_punch_unknown", "Unknown direction");
  const time = punch.punch_time ?? tr("text_not_available", "Not available");
  const otherDay = punch.punch_date && punch.punch_date !== rowDate ? punch.punch_date : null;
  return {
    id: punch.id,
    title: otherDay ? tr("text_punch_title_day", "{time} · {direction} ({date})", { time, direction, date: otherDay }) : tr("text_punch_title", "{time} · {direction}", { time, direction }),
    meta: [punch.device, punch.note, punch.event_reference].filter(Boolean).join(" · ") || tr("text_not_available", "Not available"),
    state: punch.direction === "unknown" ? "pending" : "done",
    icon: punch.direction === "in" ? LogIn : punch.direction === "out" ? LogOut : MoveHorizontal,
  };
}

/** Punch timeline for one ledger day (review panel), from GET /api/v1/attendance/days/register/{id}. Read-only: figures are the server's. */
export default function TimelineModal({ tr, locale, row, onClose }: { tr: Tr; locale: string; row: LedgerRow; onClose: () => void }) {
  const { state, reload } = useResource<DayDetail>(`/api/v1/attendance/days/register/${encodeURIComponent(row.id)}`, tr("text_day_detail_failed", "The punch evidence could not be loaded."));
  const missing = tr("text_not_available", "Not available");
  const breaks = row.break_minutes === null && row.gate_pass_minutes === null ? null : (row.break_minutes ?? 0) + (row.gate_pass_minutes ?? 0);
  const punches = state.status === "ready" ? state.data.punches : [];
  const count = punches.length;

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="punch-timeline-title">
      <DialogFrame as="div" titleId="punch-timeline-title" title={tr("text_punch_timeline_device_audit", "Punch Timeline & Device Audit")}
        subtitle={tr("text_timeline_context", "Attendance date {date} · Shift {shift}", { date: formatDate(locale, row.date) ?? missing, shift: row.shift_applied ?? row.shift_assigned ?? missing })}
        icon={History} tone="info" onClose={onClose} closeLabel={tr("text_close", "Close")}
        status={{ tone: "idle", text: state.status === "ready" ? tr("text_timeline_foot", "{count, plural, =0 {No punch events are stored} one {# punch event} other {# punch events}}; the minutes are the attendance engine's stored figures.", { count }) : tr("text_timeline_foot_loading", "The stored punch events are shown as recorded; nothing is recalculated here.") }}
        actions={<DialogButton onClick={onClose}>{tr("text_close", "Close")}</DialogButton>}>
        <DialogBody>
          <DialogSection id="punch-timeline-who" icon={UserRound} tone="info" title={tr("text_timeline_employee", "Employee and day")}>
            <PersonChip label={tr("text_timeline_employee", "Employee and day")} name={row.employee_name ?? row.employee_code} meta={[row.employee_code, row.designation, row.worker_category_code]} locale={locale} missingText={missing} />
            <StatTiles items={[
              { id: "gross", icon: MoveHorizontal, label: tr("text_gross_span", "Gross Span"), value: formatMinutes(row.gross_minutes) ?? missing },
              { id: "breaks", icon: Hourglass, tone: "warn", label: tr("text_breaksgp", "Breaks/GP"), value: formatMinutes(breaks) ?? missing },
              { id: "net", icon: Timer, tone: "ok", label: tr("text_net_working", "Net Working"), value: formatMinutes(row.net_minutes) ?? missing },
            ]} />
          </DialogSection>
          <DialogSection id="punch-timeline-events" icon={Fingerprint} tone="info" title={tr("text_timeline_events", "Punch events")} grow>
            {state.status === "error" ? (
              <InlineError message={state.message} action={<DialogButton variant="ghost" icon={RefreshCw} onClick={reload}>{tr("text_retry", "Retry")}</DialogButton>} />
            ) : state.status !== "ready" ? (
              <SkeletonStack shapes={["line", "line", "line", "line"]} label={tr("text_loading", "Loading…")} />
            ) : count === 0 ? (
              <EmptyState icon={Fingerprint} tone="neutral" title={tr("text_no_punches", "No punch events are stored for this day.")} body={tr("text_no_punches_hint", "A regularization request can add the missing punches.")} />
            ) : (
              <Timeline items={punches.map((punch) => punchEntry(tr, punch, row.date))} label={tr("text_timeline_events", "Punch events")} />
            )}
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
