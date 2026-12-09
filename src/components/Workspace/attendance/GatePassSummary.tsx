"use client";

import { CalendarClock, DoorOpen, Hourglass } from "lucide-react";
import { CheckList, Eyebrow, FactList, Meter, Pill, StatTiles, SummaryHeadline, type CheckItem } from "@/components/ui/dialog-kit";
import type { SessionStrip } from "./attendanceApi";
import { formatDate, type Tr } from "./useAttendanceText";

type Allowance = SessionStrip["gatePassAllowance"];
const MINUTES_PER_HOUR = 60;
const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;
const MS_PER_MINUTE = 60_000;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** Share of the monthly ceiling after which the allowance meter turns to the warning colour (as GatePassTab). */
const WARN_SHARE = 0.75;
/** Any fixed calendar day: only the clock part of this date is formatted. */
const CLOCK_ANCHOR = Date.UTC(2000, 0, 1);

export function hoursText(locale: string, minutes: number): string {
  return new Intl.NumberFormat(locale || undefined, { style: "unit", unit: "hour", unitDisplay: "long", maximumFractionDigits: 2 }).format(minutes / MINUTES_PER_HOUR);
}

/** Clock time `minutes` after "HH:MM", formatted for the locale; `nextDay` when it passes midnight. */
export function backBy(locale: string, from: string, minutes: number): { time: string; nextDay: boolean } | null {
  const match = CLOCK.exec(from);
  if (!match || !minutes) return null;
  const total = Number(match[1]) * MINUTES_PER_HOUR + Number(match[2]) + minutes;
  const wrapped = total % MINUTES_PER_DAY;
  const date = new Date(CLOCK_ANCHOR + wrapped * MS_PER_MINUTE);
  return { time: new Intl.DateTimeFormat(locale || undefined, { timeStyle: "short", timeZone: "UTC" }).format(date), nextDay: total >= MINUTES_PER_DAY };
}

/** Live summary of a gate-pass request: time away, when, the month's personal allowance and the checks. */
export function GatePassSummary({ tr, locale, employeeName, passType, date, fromTime, minutes, reasonLength, allowance }: {
  tr: Tr;
  locale: string;
  employeeName: string;
  passType: string;
  date: string;
  fromTime: string;
  minutes: number;
  reasonLength: number;
  allowance: Allowance | null;
}) {
  const missing = tr("text_not_available", "Not available");
  const personal = passType !== "official";
  const back = backBy(locale, fromTime, minutes);
  const checks: CheckItem[] = [];
  if (personal && allowance) {
    if (allowance.remainingRequests !== null && allowance.remainingRequests <= 0) {
      checks.push({ id: "requests", severity: "warn", text: tr("text_gp_check_no_requests", "No personal passes are left this month; the approver may refuse this one.") });
    } else if (allowance.remainingMinutes !== null && minutes > allowance.remainingMinutes) {
      checks.push({ id: "minutes", severity: "warn", text: tr("text_gp_check_over", "This pass is longer than the {left} minutes left this month.", { left: allowance.remainingMinutes }) });
    } else if (minutes > 0) {
      checks.push({ id: "within", severity: "ok", text: tr("text_gp_check_within", "Within this month's personal allowance.") });
    }
  }
  if (!personal) checks.push({ id: "official", severity: "info", text: tr("text_gp_check_official", "Official passes do not count against the personal allowance.") });
  if (!fromTime) checks.push({ id: "time", severity: "info", text: tr("text_gp_check_time", "Add the time you leave to see when you are due back.") });
  checks.push(reasonLength >= 4
    ? { id: "reason", severity: "ok", text: tr("text_gp_check_reason_ok", "A reason is given for the approver.") }
    : { id: "reason", severity: "block", text: tr("text_err_reason_4", "Give a reason of 4 to 300 characters.") });

  const ceiling = allowance?.ceilingMinutes ?? null;
  const usedAfter = (allowance?.usedMinutes ?? 0) + (personal ? minutes : 0);
  return (
    <>
      <SummaryHeadline eyebrow={tr("text_gp_time_away", "Time away")} value={minutes ? hoursText(locale, minutes) : tr("text_gp_choose_duration", "Choose a duration")}
        pill={<Pill tone={personal ? "warn" : "info"} icon={DoorOpen}>{personal ? tr("text_pass_type_personal", "Personal") : tr("text_pass_type_official", "Official duty")}</Pill>}
        caption={employeeName} />
      <FactList label={tr("text_gp_summary", "Gate pass summary")} items={[
        { id: "date", label: tr("AttendanceView_text_50", "Date"), value: formatDate(locale, date) ?? missing },
        { id: "leave", label: tr("text_gp_leaving", "Leaving at"), value: fromTime || tr("text_gp_not_set", "Not set"), tone: fromTime ? undefined : "muted" },
        { id: "back", label: tr("text_gp_back_by", "Due back by"), value: back ? (back.nextDay ? tr("text_gp_next_day", "{time} (next day)", { time: back.time }) : back.time) : tr("text_gp_not_set", "Not set"), tone: back ? undefined : "muted" },
      ]} />
      {allowance ? (
        <>
          <Eyebrow>{tr("text_gp_allowance", "This month's personal allowance")}</Eyebrow>
          {ceiling !== null && ceiling > 0 ? (
            <Meter value={usedAfter / ceiling} tone={usedAfter > ceiling ? "danger" : usedAfter / ceiling > WARN_SHARE ? "warn" : "ok"} label={tr("text_gp_allowance", "This month's personal allowance")}
              valueText={tr("text_gp_usage_ceiling", "Used {used} of {limit} minutes this month", { used: usedAfter, limit: ceiling })} />
          ) : null}
          <StatTiles items={[
            { id: "used", icon: Hourglass, label: tr("text_gp_used_minutes", "Minutes used"), value: ceiling !== null ? tr("text_gp_of", "{used} / {limit}", { used: allowance.usedMinutes, limit: ceiling }) : String(allowance.usedMinutes) },
            { id: "requests", icon: CalendarClock, label: tr("text_gp_used_requests", "Passes used"), value: allowance.requestLimit !== null ? tr("text_gp_of", "{used} / {limit}", { used: allowance.usedRequests, limit: allowance.requestLimit }) : String(allowance.usedRequests) },
          ]} />
        </>
      ) : null}
      <CheckList items={checks} label={tr("text_gp_checks", "Checks")} />
    </>
  );
}
