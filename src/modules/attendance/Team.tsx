"use client";

import { missingText } from "@/lib/display/missing";
import { useMemo, useState, type CSSProperties } from "react";
import { CalendarDays, ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Search, Users } from "lucide-react";
import { Avatar, Button, EmptyState, ErrorState, IconButton, Input, Panel, Select, SkeletonRows, cx, ui } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { downloadCSV } from "@/utils/exportUtils";
import { useTeam, type TeamMember } from "./data";
import { attendanceRate, hoursLabel, monthLabel, monthOf, monthRange, percentLabel, shiftMonth, type Month } from "./format";
import { useAtt } from "./i18n";
import { MonthView } from "./month";
import { StatStrip } from "./shared";
import { DialogBody, DialogFrame, KitDialog, PersonChip, StatTiles } from "@/components/ui/dialog-kit";
import styles from "./Attendance.module.css";

type SortKey = "name" | "department" | "present" | "absent" | "rate" | "hours" | "overtime";

/** Attendance rate below which the bar turns to the warning colour (percent of working days). */
const LOW_RATE = 85;
const FULL = 100;
const MINUTES_PER_HOUR = 60;

const name = (member: TeamMember) => `${member.firstName ?? ""} ${member.lastName ?? ""}`.trim() || member.employeeCode;
const rateOf = (member: TeamMember) => attendanceRate({ present: member.present, half_day: member.halfDay, absent: member.absent });

export default function Team({ canDecide, canRequest, onRequestRegularisation }: { canDecide: boolean; canRequest: boolean; onRequestRegularisation: (date: string, employeeId: string) => void }) {
  const { t, tc, locale } = useAtt("Team");
  const current = monthOf(new Date());
  const [month, setMonth] = useState<Month>(current);
  const range = monthRange(month);
  const team = useTeam(range.from, range.to, true);
  const [query, setQuery] = useState("");
  const [department, setDepartment] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "name", desc: false });
  const [open, setOpen] = useState<TeamMember | null>(null);
  const isCurrent = month.year === current.year && month.month === current.month;
  const title = monthLabel(month, locale);

  const members = useMemo<TeamMember[]>(() => team.data?.employees ?? [], [team.data]);
  const departments = useMemo<string[]>(() => Array.from(new Set(members.map((member) => member.department).filter((value): value is string => Boolean(value)))).sort(), [members]);
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const value = (member: TeamMember): string | number => ({
      name: name(member).toLowerCase(), department: (member.department ?? "").toLowerCase(), present: member.present + member.halfDay * 0.5,
      absent: member.absent, rate: rateOf(member) ?? -1, hours: member.productiveMinutes, overtime: member.payableOtMinutes,
    })[sort.key];
    return members
      .filter((member) => (!department || member.department === department) && (!needle || `${name(member)} ${member.employeeCode} ${member.designation}`.toLowerCase().includes(needle)))
      .sort((a, b) => {
        const left = value(a);
        const right = value(b);
        const order = typeof left === "number" && typeof right === "number" ? left - right : String(left).localeCompare(String(right), locale);
        return sort.desc ? -order : order;
      });
  }, [members, query, department, sort, locale]);

  const summary = team.data?.summary;
  const overallRate = summary ? attendanceRate({ present: summary.present, half_day: summary.halfDay, absent: summary.absent }) : null;
  const sortHeader = (key: SortKey, label: string, numeric = false) => (
    <th className={cx(numeric && ui.numeric)} aria-sort={sort.key === key ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button type="button" className={ui.sortButton} onClick={() => setSort((value) => ({ key, desc: value.key === key ? !value.desc : numeric }))}>
        {label}{sort.key === key && (sort.desc ? <ArrowDown aria-hidden="true" /> : <ArrowUp aria-hidden="true" />)}
      </button>
    </th>
  );

  function exportCsv() {
    downloadCSV(`attendance-${range.from.slice(0, 7)}.csv`,
      [t("csv_code"), t("csv_name"), t("csv_designation"), t("csv_department"), t("csv_location"), t("csv_recorded"), t("csv_present"), t("csv_half"), t("csv_absent"), t("csv_other"), t("csv_rate"), t("csv_hours"), t("csv_overtime")],
      rows.map((member) => [member.employeeCode, name(member), member.designation, member.department, member.location, member.recordedDays, member.present, member.halfDay, member.absent, member.other,
        rateOf(member) ?? "", (member.productiveMinutes / MINUTES_PER_HOUR).toFixed(1), (member.payableOtMinutes / MINUTES_PER_HOUR).toFixed(1)]));
  }

  return (
    <div className={styles.section}>
      <div className={styles.toolbar}>
        <div className={styles.monthNav}>
          <IconButton label={t("prev_month")} icon={ChevronLeft} variant="ghost" onClick={() => setMonth((value) => shiftMonth(value, -1))} />
          <h3 className={styles.monthTitle} aria-live="polite">{title}</h3>
          <IconButton label={t("next_month")} icon={ChevronRight} variant="ghost" onClick={() => setMonth((value) => shiftMonth(value, 1))} disabled={isCurrent} />
          {!isCurrent && <Button size="sm" variant="ghost" onClick={() => setMonth(current)}>{t("this_month")}</Button>}
        </div>
        <div className={styles.toolbarEnd}>
          <div className={ui.searchBox}><Search aria-hidden="true" /><Input type="search" aria-label={t("search_aria")} placeholder={t("search_ph")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
          {departments.length > 1 && (
            <Select aria-label={t("dept_aria")} value={department} onChange={(event) => setDepartment(event.target.value)}>
              <option value="">{t("all_depts")}</option>
              {departments.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
            </Select>
          )}
          <Button icon={Download} onClick={exportCsv} disabled={rows.length === 0}>{t("export")}</Button>
        </div>
      </div>

      {summary && (
        <StatStrip label={t("summary_aria", { month: title })} items={[
          { label: team.data?.scope.kind === "tenant" ? t("s_employees") : t("s_team"), value: new Intl.NumberFormat(locale).format(summary.visibleEmployees) },
          { label: t("s_attendance"), value: percentLabel(overallRate, locale), note: t("s_of_working") },
          { label: t("s_absent"), value: summary.absent, tone: summary.absent ? "danger" : undefined },
          { label: t("s_half"), value: summary.halfDay },
          { label: t("s_hours"), value: hoursLabel(summary.productiveMinutes, locale) },
          { label: t("s_ot"), value: hoursLabel(summary.payableOtMinutes, locale) },
        ]} />
      )}

      <Panel flush fill>
        {team.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(team.error)} onRetry={() => void team.mutate()} /></div>
          : !team.data ? <SkeletonRows rows={8} columns={7} />
            : rows.length === 0 ? <EmptyState icon={Users} title={members.length ? t("nobody_title") : t("none_title")}>{members.length ? t("nobody_hint") : t("none_hint", { month: title })}</EmptyState>
              : (
                <PagedRows<TeamMember> rows={rows}>
                  {(pageRows, pager) => (
                    <>
                      <div className={ui.tableWrap}>
                        <table className={ui.table}>
                          <thead>
                            <tr>
                              {sortHeader("name", t("th_employee"))}
                              {sortHeader("department", t("th_department"))}
                              {sortHeader("present", t("th_present"), true)}
                              {sortHeader("absent", t("th_absent"), true)}
                              {sortHeader("rate", t("th_attendance"), true)}
                              {sortHeader("hours", t("th_hours"), true)}
                              {sortHeader("overtime", t("th_overtime"), true)}
                            </tr>
                          </thead>
                          <tbody>
                            {pageRows.map((member) => {
                              const rate = rateOf(member);
                              return (
                                <tr key={member.id} className={ui.rowClickable} onClick={() => setOpen(member)}>
                                  <td>
                                    <button type="button" className={styles.personButton} onClick={(event) => { event.stopPropagation(); setOpen(member); }}>
                                      <Avatar name={name(member)} size={28} />
                                      <span className={styles.person}><span className={styles.personName}>{name(member)}</span><span className={styles.personCode}>{member.employeeCode}{member.designation ? ` · ${member.designation}` : ""}</span></span>
                                    </button>
                                  </td>
                                  <td><span className={styles.cellTruncate} title={member.department || undefined}>{member.department || missingText(locale)}</span></td>
                                  <td className={ui.numeric}>{member.present}{member.halfDay ? <span className={ui.muted}> {t("half_suffix", { count: member.halfDay })}</span> : null}</td>
                                  <td className={cx(ui.numeric, member.absent > 0 && styles["text-danger"])}>{member.absent}</td>
                                  <td className={ui.numeric}>
                                    <span className={styles.rate}>
                                      <span className={styles.rateBar} aria-hidden="true"><span style={{ "--rate": `${Math.max(0, Math.min(FULL, rate ?? 0))}%` } as CSSProperties} className={cx(styles.rateFill, rate !== null && rate < LOW_RATE && styles.rateLow)} /></span>
                                      {percentLabel(rate, locale)}
                                    </span>
                                  </td>
                                  <td className={ui.numeric}>{hoursLabel(member.productiveMinutes, locale)}</td>
                                  <td className={ui.numeric}>{member.payableOtMinutes ? hoursLabel(member.payableOtMinutes, locale) : missingText(locale)}</td>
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
      </Panel>

      {open && (
        <KitDialog archetype="review" open onClose={() => setOpen(null)} labelledBy="team-member-title">
          <DialogFrame as="div" titleId="team-member-title" title={name(open)} subtitle={title} icon={CalendarDays} hue={3} onClose={() => setOpen(null)} closeLabel={tc("close")}
            headerExtra={<PersonChip label={t("member")} name={name(open)} meta={[open.employeeCode, open.designation, open.department, open.location]} locale={locale} />}>
            <DialogBody>
              <StatTiles items={[
                { id: "present", label: t("th_present"), value: open.present, tone: "ok" },
                { id: "absent", label: t("th_absent"), value: open.absent, tone: open.absent > 0 ? "danger" : "neutral" },
                { id: "rate", label: t("th_attendance"), value: percentLabel(rateOf(open), locale) },
                { id: "hours", label: t("th_hours"), value: hoursLabel(open.productiveMinutes, locale) },
              ]} />
              <MonthView key={open.id} employeeId={open.id} canDecide={canDecide} canRequest={canRequest} initialMonth={month} compact
                onRequestRegularisation={(date) => { const id = open.id; setOpen(null); onRequestRegularisation(date, id); }} />
            </DialogBody>
          </DialogFrame>
        </KitDialog>
      )}
    </div>
  );
}
