"use client";

import { ArrowRight, CalendarRange, CircleAlert, CircleCheck, CircleX, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import styles from "./LeaveApplication.module.css";
import { formatDays, formatLeaveDate, type Resource, type Translate } from "./leave-client";
import { sortIssues, type LeaveQuote, type QuoteDay, type QuoteIssue, type QuoteIssueSeverity, type QuoteView, type UpcomingHoliday } from "./leave-quote-client";
import { hueOf, LeaveTypeIcon } from "./LeaveTypePicker";

const NS = "components.Leave.LeaveApplicationDialog";
const DAYS_IN_WEEK = 7;
/** Any Monday: the calendar's weekday header is built from the week starting on it. */
const A_MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;

type Tone = "counted" | "half" | "rest" | "holiday" | "bridged";
const TONES: readonly Tone[] = ["counted", "half", "rest", "holiday", "bridged"];
const SEVERITY_ICON: Record<QuoteIssueSeverity, LucideIcon> = { block: CircleX, warn: TriangleAlert, info: Info };

const utc = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function toneOf(day: QuoteDay): Tone {
  if (day.sandwiched) return "bridged";
  if (day.charge === 0) return day.kind === "holiday" ? "holiday" : "rest";
  return day.charge < 1 ? "half" : "counted";
}

function issueText(issue: QuoteIssue, t: Translate, locale: string): string {
  const days = Number(issue.params.days ?? 0);
  const available = Number(issue.params.available ?? 0);
  switch (issue.code) {
    case "work_week_not_configured": return t(`${NS}.issue_work_week`, "Weekly offs are not set up for your company yet, so every date counts. HR can set the work week in company settings.");
    case "no_working_days": return t(`${NS}.issue_no_working_days`, "None of these dates is a working day, so there is nothing to apply for.");
    case "insufficient_balance": return t(`${NS}.issue_insufficient_balance`, "Not enough balance: {available, plural, one {# day} other {# days}} available.", { available });
    case "negative_balance_allowed": return t(`${NS}.issue_negative_allowed`, "This takes the balance below zero, which this leave type allows.");
    case "overlap": return t(`${NS}.issue_overlap`, "Clashes with leave already requested from {from} to {to}.", { from: formatLeaveDate(String(issue.params.startsOn ?? ""), locale), to: formatLeaveDate(String(issue.params.endsOn ?? ""), locale) });
    case "half_day_not_allowed": return t(`${NS}.issue_half_day_not_allowed`, "Half days are not allowed for this leave type.");
    case "below_min_days": return t(`${NS}.issue_below_min_days`, "This leave type needs at least {days, plural, one {# day} other {# days}} per request.", { days });
    case "above_max_days": return t(`${NS}.issue_above_max_days`, "This leave type allows at most {days, plural, one {# day} other {# days}} per request.", { days });
    case "advance_notice": return t(`${NS}.issue_advance_notice`, "Apply at least {days, plural, one {# day} other {# days}} ahead; your approver will see the short notice.", { days });
    case "backdate_limit": return t(`${NS}.issue_backdate_limit`, "This starts more than {days, plural, one {# day} other {# days}} ago; your approver will see it is late.", { days });
    case "document_required": return t(`${NS}.issue_document_required`, "Leave of more than {days, plural, one {# day} other {# days}} needs a supporting document.", { days });
    case "sandwich_applied": return t(`${NS}.issue_sandwich_applied`, "{days, plural, one {# weekly off or holiday counts because it falls} other {# weekly offs or holidays count because they fall}} between leave days.", { days });
    case "manual_days": return t(`${NS}.issue_manual_days`, "You set your own day count; the calendar counts {days, plural, one {# day} other {# days}}.", { days });
    default: {
      const unknown: never = issue.code;
      return String(unknown);
    }
  }
}

/** The days of a span grouped by month, each with the blank cells that put its first day under the right weekday. */
function months(days: readonly QuoteDay[], locale: string) {
  const caption = new Intl.DateTimeFormat(locale || undefined, { month: "long", year: "numeric", timeZone: "UTC" });
  const groups: Array<{ key: string; label: string; lead: number; days: QuoteDay[] }> = [];
  for (const day of days) {
    const key = day.date.slice(0, 7);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      group = { key, label: caption.format(utc(day.date)), lead: (utc(day.date).getUTCDay() + DAYS_IN_WEEK - 1) % DAYS_IN_WEEK, days: [] };
      groups.push(group);
    }
    group.days.push(day);
  }
  return groups;
}

function QuoteCalendar({ quote, t, locale }: { quote: LeaveQuote; t: Translate; locale: string }) {
  const weekday = new Intl.DateTimeFormat(locale || undefined, { weekday: "narrow", timeZone: "UTC" });
  const full = new Intl.DateTimeFormat(locale || undefined, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  const present = new Set(quote.days.map(toneOf));
  const legend: Record<Tone, string> = {
    counted: t(`${NS}.legend_counted`, "Counted"),
    half: t(`${NS}.legend_half`, "Half day"),
    rest: t(`${NS}.legend_rest`, "Weekly off"),
    holiday: t(`${NS}.legend_holiday`, "Holiday"),
    bridged: t(`${NS}.legend_bridged`, "Counted between leave days"),
  };
  const weekHeader = (
    <div className={styles.calWeek} aria-hidden="true">
      {Array.from({ length: DAYS_IN_WEEK }, (_, index) => <span key={index}>{weekday.format(new Date(A_MONDAY + index * DAY_MS))}</span>)}
    </div>
  );
  return (
    <div className={styles.calendar}>
      <div className={styles.calScroll}>
        {months(quote.days, locale).map((month) => (
          <div key={month.key} className={styles.calMonth}>
            <p className={styles.calCaption}>{month.label}</p>
            {weekHeader}
            <ol className={styles.calGrid} aria-label={month.label}>
              {Array.from({ length: month.lead }, (_, index) => <li key={`lead-${index}`} className={styles.calBlank} aria-hidden="true" />)}
              {month.days.map((day) => {
                const tone = toneOf(day);
                const label = t(`${NS}.text_day_label`, "{date}: {tone, select, counted {counted} half {half day} rest {weekly off} holiday {holiday, {name}} bridged {counted, falls between leave days} other {}}", { date: full.format(utc(day.date)), tone, name: day.holidayName ?? "" });
                return (
                  <li key={day.date} className={styles.calDay} data-tone={tone} aria-label={label} title={day.holidayName ?? undefined}>
                    {utc(day.date).getUTCDate()}
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
      <ul className={styles.legend} aria-hidden="true">
        {TONES.filter((tone) => present.has(tone)).map((tone) => <li key={tone} data-tone={tone}><span className={styles.swatch} />{legend[tone]}</li>)}
      </ul>
    </div>
  );
}

function QuoteBalance({ quote, t, locale }: { quote: LeaveQuote; t: Translate; locale: string }) {
  const { available, after, tracked } = quote.balance;
  if (!tracked || available === null || after === null) {
    return <p className={styles.balanceNote}>{t(`${NS}.text_balance_untracked`, "This leave type has no tracked balance.")}</p>;
  }
  const short = after < 0;
  const left = available > 0 ? clamp01(after / available) : 0;
  const used = available > 0 ? clamp01(Math.min(quote.requestedDays, available) / available) : 0;
  return (
    <div className={styles.balance} data-short={short}>
      <div className={styles.balanceHead}>
        <span className={styles.sectionLabel}>{t(`${NS}.label_balance`, "Balance")}</span>
        <span className={styles.balanceFigures} aria-hidden="true">
          {formatDays(available, locale)}
          <ArrowRight size={14} className={styles.flipRtl} />
          <strong>{formatDays(after, locale)}</strong>
        </span>
      </div>
      <div className={styles.meter} aria-hidden="true">
        <span className={styles.meterLeft} style={{ "--fill": left } as CSSProperties} />
        <span className={styles.meterUsed} style={{ "--fill": used } as CSSProperties} />
      </div>
      <p className={styles.balanceNote}>
        {short
          ? t(`${NS}.text_balance_short`, "{short, plural, one {# day} other {# days}} more than the balance of {available, plural, other {#}}", { short: -after, available })
          : t(`${NS}.text_balance_after`, "{after, plural, other {#}} of {available, plural, one {# day} other {# days}} left after this request", { after, available })}
      </p>
    </div>
  );
}

function QuoteChecks({ quote, t, locale }: { quote: LeaveQuote; t: Translate; locale: string }) {
  const issues = sortIssues(quote.issues);
  const clear = !issues.some((issue) => issue.severity !== "info");
  return (
    <ul className={styles.checks} aria-label={t(`${NS}.label_checks`, "Checks")}>
      {issues.map((issue) => {
        const Icon = SEVERITY_ICON[issue.severity];
        return <li key={issue.code} data-severity={issue.severity}><Icon size={16} aria-hidden="true" /><span>{issueText(issue, t, locale)}</span></li>;
      })}
      {clear && (
        <li data-severity="ok">
          <CircleCheck size={16} aria-hidden="true" />
          <span>{quote.balance.tracked ? t(`${NS}.text_all_clear`, "No clashes, and the balance covers it.") : t(`${NS}.text_all_clear_untracked`, "No clashes with other leave.")}</span>
        </li>
      )}
    </ul>
  );
}

/** The person's next holidays, so leave can be planned around them before any dates are chosen. */
function UpcomingHolidays({ holidays, t, locale }: { holidays: Resource<UpcomingHoliday[]> | null; t: Translate; locale: string }) {
  if (!holidays) return null;
  const day = new Intl.DateTimeFormat(locale || undefined, { day: "numeric", timeZone: "UTC" });
  const month = new Intl.DateTimeFormat(locale || undefined, { month: "short", timeZone: "UTC" });
  const when = new Intl.DateTimeFormat(locale || undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <section className={styles.upcoming} aria-labelledby="leave-upcoming-head">
      <p id="leave-upcoming-head" className={styles.sectionLabel}>{t(`${NS}.text_upcoming_holidays`, "Upcoming holidays")}</p>
      {holidays.status === "loading" && <span className={`${styles.skeleton} ${styles.skelBlock}`} aria-hidden="true" />}
      {holidays.status === "error" && <p className={styles.balanceNote}>{t(`${NS}.text_holidays_failed`, "Holidays could not be loaded.")}</p>}
      {holidays.status === "ready" && holidays.data.length === 0 && <p className={styles.balanceNote}>{t(`${NS}.text_holidays_none`, "No holidays in the coming months.")}</p>}
      {holidays.status === "ready" && holidays.data.length > 0 && (
        <ul className={styles.holidayList}>
          {holidays.data.map((holiday) => (
            <li key={`${holiday.date}:${holiday.name}`}>
              <span className={styles.holidayDate} aria-hidden="true">
                <span className={styles.holidayDay}>{day.format(utc(holiday.date))}</span>
                <span className={styles.holidayMonth}>{month.format(utc(holiday.date))}</span>
              </span>
              <span className={styles.holidayText}>
                <span className={styles.holidayName} title={holiday.name}>{holiday.name}</span>
                <span className={styles.holidayWhen}>{when.format(utc(holiday.date))}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

type PanelProps = {
  view: QuoteView;
  typeName: string | null;
  holidays: Resource<UpcomingHoliday[]> | null;
  t: Translate;
  locale: string;
  children?: ReactNode;
};

/** The live summary beside the form: what the request will use, day by day, and whether it can go through. */
export function LeaveQuotePanel({ view, typeName, holidays, t, locale, children }: PanelProps) {
  if (view.status === "idle") {
    return (
      <div className={styles.panelBody}>
        <div className={styles.panelEmpty}>
          <span className={styles.emptyArt} aria-hidden="true"><CalendarRange size={24} /></span>
          <p className={styles.emptyTitle}>{t(`${NS}.text_quote_empty_title`, "Leave at a glance")}</p>
          <p className={styles.emptyBody}>{t(`${NS}.text_quote_empty`, "Pick a leave type and dates to see the days that count, the balance after, and any clashes.")}</p>
        </div>
        <UpcomingHolidays holidays={holidays} t={t} locale={locale} />
      </div>
    );
  }
  if (view.status === "loading") {
    return (
      <div className={styles.panelBody} aria-busy="true">
        <span className={styles.srOnly} role="status">{t(`${NS}.text_quote_loading`, "Working out the days…")}</span>
        <span className={`${styles.skeleton} ${styles.skelTitle}`} aria-hidden="true" />
        <span className={`${styles.skeleton} ${styles.skelLine}`} aria-hidden="true" />
        <span className={`${styles.skeleton} ${styles.skelBlock}`} aria-hidden="true" />
        <span className={`${styles.skeleton} ${styles.skelLine}`} aria-hidden="true" />
      </div>
    );
  }
  if (view.status === "error") {
    return (
      <div className={styles.panelBody}>
        <p className={styles.panelError} role="alert"><CircleAlert size={16} aria-hidden="true" /><span>{view.message}</span></p>
        <p className={styles.balanceNote}>{t(`${NS}.text_quote_failed`, "The days could not be worked out. Enter the days to debit yourself.")}</p>
        {children}
      </div>
    );
  }
  const { quote } = view;
  const range = new Intl.DateTimeFormat(locale || undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return (
    <div className={styles.panelBody}>
      <div className={styles.headline}>
        <p className={styles.eyebrow}>{t(`${NS}.text_summary`, "Leave summary")}</p>
        <div className={styles.bigRow}>
          <span className={styles.bigNumber}>{formatDays(quote.requestedDays, locale)}</span>
          <span className={styles.bigUnit}>{t(`${NS}.text_unit_days`, "{days, plural, one {day} other {days}}", { days: quote.requestedDays })}</span>
          {typeName && <span className={`${styles.typePill} ${styles.hued}`} data-hue={hueOf(quote.leaveType)}><LeaveTypeIcon code={quote.leaveType} size={14} />{typeName}</span>}
        </div>
        <p className={styles.range}>
          <CalendarRange size={14} aria-hidden="true" />
          {quote.startsOn === quote.endsOn ? range.format(utc(quote.startsOn)) : range.formatRange(utc(quote.startsOn), utc(quote.endsOn))}
        </p>
      </div>
      <QuoteCalendar quote={quote} t={t} locale={locale} />
      <QuoteBalance quote={quote} t={t} locale={locale} />
      <QuoteChecks quote={quote} t={t} locale={locale} />
      {children}
    </div>
  );
}
