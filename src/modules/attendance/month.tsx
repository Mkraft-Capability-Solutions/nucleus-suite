"use client";

import { missingText } from "@/lib/display/missing";
import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, List, Lock } from "lucide-react";
import { Badge, Button, EmptyState, ErrorState, IconButton, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useDays, type AttendanceDay } from "./data";
import {
  DAY_TONE, attendanceRate, calendarWeeks, countDays, dayKind, dayLabel, hm, hoursLabel, isWeekendColumn, isoDay, monthLabel, monthOf, monthRange,
  percentLabel, shiftMonth, weekdayLabels, type DayKind, type Month,
} from "./format";
import { useAtt } from "./i18n";
import { StatStrip } from "./shared";
import { DayDrawer } from "./DayDrawer";
import styles from "./Attendance.module.css";

export { DayDrawer };

/** Browser-storage key for the calendar/list preference. */
const VIEW_KEY = "nucleus_attendance_month_view";
const LEGEND_KINDS: readonly DayKind[] = ["present", "half_day", "absent", "leave", "holiday", "pending"];

const KIND_CLASS: Record<DayKind, string> = {
  present: styles.kindPresent, half_day: styles.kindHalf, absent: styles.kindAbsent, leave: styles.kindLeave,
  holiday: styles.kindHoliday, weekly_off: styles.kindOff, pending: styles.kindPending, other: styles.kindOther,
};

/* ------------------------------------------------------------------ */
/* Month: navigation, summary, calendar or list                        */
/* ------------------------------------------------------------------ */

export function MonthView({ employeeId, canDecide, canRequest, onRequestRegularisation, initialMonth, compact = false }: {
  employeeId: string;
  canDecide: boolean;
  canRequest: boolean;
  onRequestRegularisation?: (date: string) => void;
  initialMonth?: Month;
  /** Inside a drawer: no list/calendar switch, smaller summary. */
  compact?: boolean;
}) {
  const { t, tc, locale } = useAtt("Month");
  const today = isoDay(new Date());
  const current = monthOf(new Date());
  const [month, setMonth] = useState<Month>(initialMonth ?? current);
  const [view, setViewState] = useState<"calendar" | "list">(() => {
    try { return typeof window !== "undefined" && localStorage.getItem(VIEW_KEY) === "list" ? "list" : "calendar"; } catch { return "calendar"; }
  });
  const [openDay, setOpenDay] = useState<AttendanceDay | null>(null);
  const range = monthRange(month);
  const days = useDays(employeeId, range.from, range.to);
  const rows = days.data ?? [];
  const byDate = new Map<string, AttendanceDay>(rows.map((day) => [day.work_date.slice(0, 10), day] as const));
  const counts = countDays(rows.map((day) => day.status));
  const rate = attendanceRate(counts);
  const productive = rows.reduce((total, day) => total + (day.productive_minutes ?? 0), 0);
  const overtime = rows.reduce((total, day) => total + (day.payable_ot_minutes ?? 0), 0);
  const isCurrent = month.year === current.year && month.month === current.month;
  const setView = (next: "calendar" | "list") => { setViewState(next); try { localStorage.setItem(VIEW_KEY, next); } catch { /* storage blocked: the choice still applies to this tab */ } };
  const shownView = compact ? "calendar" : view;
  const title = monthLabel(month, locale);
  const weekdays = weekdayLabels(locale);

  return (
    <div className={styles.month}>
      <div className={styles.monthBar}>
        <div className={styles.monthNav}>
          <IconButton label={t("prev_month")} icon={ChevronLeft} variant="ghost" onClick={() => setMonth((value) => shiftMonth(value, -1))} />
          <h3 className={styles.monthTitle} aria-live="polite">{title}</h3>
          <IconButton label={t("next_month")} icon={ChevronRight} variant="ghost" onClick={() => setMonth((value) => shiftMonth(value, 1))} disabled={isCurrent} />
          {!isCurrent && <Button size="sm" variant="ghost" onClick={() => setMonth(current)}>{t("this_month")}</Button>}
        </div>
        {!compact && (
          <div className={ui.pills} role="group" aria-label={t("view_aria")}>
            <button type="button" className={ui.pill} aria-pressed={view === "calendar"} onClick={() => setView("calendar")}><CalendarDays aria-hidden="true" />{t("view_calendar")}</button>
            <button type="button" className={ui.pill} aria-pressed={view === "list"} onClick={() => setView("list")}><List aria-hidden="true" />{t("view_list")}</button>
          </div>
        )}
      </div>

      <StatStrip label={t("summary_aria", { month: title })} items={[
        { label: t("s_present"), value: counts.present, note: counts.half_day ? t("s_half_note", { count: counts.half_day }) : undefined },
        { label: t("s_absent"), value: counts.absent, tone: counts.absent ? "danger" : undefined },
        { label: t("s_on_leave"), value: counts.leave },
        { label: t("s_attendance"), value: percentLabel(rate, locale), note: t("s_of_working") },
        ...(compact ? [] : [
          { label: t("s_hours"), value: hoursLabel(productive, locale), note: t("s_productive") },
          { label: t("s_overtime"), value: hoursLabel(overtime, locale), note: t("s_payable") },
        ]),
      ]} />

      {days.error ? (
        <ErrorState message={userErrorMessage(days.error)} onRetry={() => void days.mutate()} />
      ) : !days.data ? (
        <SkeletonRows rows={5} columns={7} />
      ) : shownView === "calendar" ? (
        <>
          <table className={styles.calendar} aria-label={t("cal_aria", { month: title })}>
            <thead><tr>{weekdays.map((name) => <th key={name} scope="col"><abbr title={name}>{name}</abbr></th>)}</tr></thead>
            <tbody>
              {calendarWeeks(month).map((week, index) => (
                <tr key={index}>
                  {week.map((date, position) => {
                    if (!date) return <td key={`pad-${position}`} className={styles.padCell} />;
                    const day = byDate.get(date);
                    const kind = day ? dayKind(day.status) : null;
                    const future = date > today;
                    const weekend = isWeekendColumn(position);
                    const label = kind ? tc(`day_${kind}`) : future ? t("upcoming") : weekend ? t("weekend") : t("no_record");
                    const worked = day?.productive_minutes ? hm(day.productive_minutes) : null;
                    return (
                      <td key={date}>
                        <button type="button" className={cx(styles.dayCell, kind && KIND_CLASS[kind], !day && styles.dayEmpty, date === today && styles.dayToday)}
                          onClick={() => day && setOpenDay(day)} disabled={!day}
                          aria-label={worked ? t("day_aria_worked", { date: dayLabel(date, locale, true), label, hours: worked }) : t("day_aria", { date: dayLabel(date, locale, true), label })}>
                          <span className={styles.dayNumber}>{new Intl.NumberFormat(locale).format(Number(date.slice(8)))}</span>
                          <span className={styles.dayStatus}>{kind ? tc(`day_${kind}`) : future || weekend ? "" : t("no_record")}</span>
                          {day && (day.productive_minutes ?? 0) > 0 && <span className={styles.dayHours}>{hm(day.productive_minutes)}</span>}
                          {day?.locked && <Lock className={styles.dayLock} aria-hidden="true" />}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className={styles.legend} aria-label={t("legend_aria")}>
            {LEGEND_KINDS.map((kind) => (
              <li key={kind}><span className={cx(styles.legendSwatch, KIND_CLASS[kind])} aria-hidden="true" />{tc(`day_${kind}`)}</li>
            ))}
            <li><Lock className={styles.legendLock} aria-hidden="true" />{t("legend_locked")}</li>
          </ul>
        </>
      ) : rows.length === 0 ? (
        <EmptyState icon={CalendarDays} title={t("empty_title")}>{t("empty_body")}</EmptyState>
      ) : (
        <PagedRows<AttendanceDay> rows={[...rows].sort((a, b) => a.work_date.localeCompare(b.work_date))}>
          {(pageRows, pager) => (
            <>
              <div className={ui.tableWrap}>
                <table className={ui.table}>
                  <thead><tr><th>{t("th_date")}</th><th>{t("th_shift")}</th><th className={ui.numeric}>{t("th_span")}</th><th className={ui.numeric}>{t("th_worked")}</th><th className={cx(ui.numeric, styles.hideSm)}>{t("th_breaks")}</th><th className={cx(ui.numeric, styles.hideSm)}>{t("th_overtime")}</th><th>{t("th_status")}</th></tr></thead>
                  <tbody>
                    {pageRows.map((day) => {
                      const kind = dayKind(day.status);
                      return (
                        <tr key={day.id} className={ui.rowClickable} onClick={() => setOpenDay(day)}>
                          <td className={ui.nowrap}><button type="button" className={styles.linkButton} onClick={(event) => { event.stopPropagation(); setOpenDay(day); }}>{dayLabel(day.work_date, locale)}</button></td>
                          <td>{day.assigned_shift ?? missingText(locale)}</td>
                          <td className={ui.numeric}>{hm(day.gross_span_minutes)}</td>
                          <td className={ui.numeric}>{hm(day.productive_minutes)}</td>
                          <td className={cx(ui.numeric, styles.hideSm)}>{hm(day.break_minutes)}</td>
                          <td className={cx(ui.numeric, styles.hideSm)}>{hm(day.payable_ot_minutes)}</td>
                          <td><span className={styles.statusCell}><Badge tone={DAY_TONE[kind]}>{tc(`day_${kind}`)}</Badge>{day.locked && <Lock className={styles.lockIcon} aria-label={t("locked")} />}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {pager}
            </>
          )}
        </PagedRows>
      )}

      {openDay && (
        <DayDrawer day={openDay} canDecide={canDecide} canRequest={canRequest}
          onClose={() => setOpenDay(null)}
          onRequestRegularisation={onRequestRegularisation ? (date) => { setOpenDay(null); onRequestRegularisation(date); } : undefined}
          onChanged={() => { const id = openDay.id; void days.mutate().then((fresh) => { const found = fresh?.find((entry) => entry.id === id); if (found) setOpenDay(found); }); }} />
      )}
    </div>
  );
}
