"use client";

import { useState } from "react";
import { CalendarDays, History, Users } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { useHRMS } from "@/context/HRMSContext";
import { NavPageTitle } from "@/lib/nav-page-title";
import type { MyWeek, TeamWeek } from "@/lib/timesheets/api-types";
import { addDays, mondayOf, weekStatus } from "@/lib/timesheets/week";
import { useResource } from "../../attendance/useResource";
import styles from "../TimeTracking.module.css";
import { badgeClass, browserToday, formatDate, formatHours, useScreenText, type Text } from "../format";
import { Kpi, PeriodNav, ResourceState, Tabs } from "../shared";
import { NS, WEEK_STATUS_KEY, WEEK_STATUS_TONE } from "./model";
import TeamTimesheets from "./TeamTimesheets";
import WeekEditor from "./WeekEditor";

type Tab = "week" | "history" | "team";
type Toast = (title: string, message: string, type?: "success" | "error" | "info" | "warning") => void;
const TEAM_STATUSES = ["submitted", "approved", "returned", "rejected", "draft"] as const;

/** A signature of the stored week, so the editor restarts from the server state whenever it changes. */
const weekSignature = (data: MyWeek) => JSON.stringify([data.week.weekStart, data.week.status, data.week.notes, data.week.rows.map((row) => [row.key, row.minutes, row.statuses])]);

/**
 * Timesheets (Time → Time tracking → Timesheets). My week: book hours per project and task for each day, save as
 * draft or submit for approval. My timesheets: recent weeks. Team approvals: the weeks of direct reports (or the
 * whole organisation for full-scope roles) with approve / return / reject. Data: /api/v1/timesheets/week.
 */
export default function TimesheetsScreen() {
  const { tx, locale } = useScreenText(NS);
  const { showToast } = (useHRMS() ?? {}) as { showToast?: Toast };
  const [today] = useState(browserToday);
  const currentWeek = mondayOf(today);
  const [tab, setTab] = useState<Tab>("week");
  const [weekStart, setWeekStart] = useState(currentWeek);
  const [teamStatus, setTeamStatus] = useState("");

  const mine = useResource<MyWeek>(`/api/v1/timesheets/week?view=mine&weekStart=${weekStart}`, tx("load_failed"));
  const viewer = mine.state.status === "ready" ? mine.state.data.viewer : null;
  const teamPath = tab === "team" && viewer?.canViewTeam ? `/api/v1/timesheets/week?view=team&weekStart=${weekStart}${teamStatus ? `&status=${teamStatus}` : ""}` : null;
  const team = useResource<TeamWeek>(teamPath, tx("load_failed"));
  const myWeek = mine.state.status === "ready" ? mine.state.data : null;

  const tabs = [
    { id: "week" as const, label: tx("tab_week"), icon: <CalendarDays size={15} aria-hidden="true" /> },
    { id: "history" as const, label: tx("tab_history"), icon: <History size={15} aria-hidden="true" /> },
    ...(viewer?.canViewTeam ? [{ id: "team" as const, label: tx("tab_team"), icon: <Users size={15} aria-hidden="true" /> }] : []),
  ];
  const shift = (days: number) => setWeekStart((value) => addDays(value, days));

  return (
    <div className={styles.screen}>
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h2><NavPageTitle fallback={tx("title")} /></h2>
          <p>{tx("subtitle")}</p>
        </div>
      </div>

      <Tabs<Tab> tabs={tabs} active={tab} onChange={setTab} label={tx("title")} />

      {tab !== "history" && (
        <div className={styles.toolbar}>
          <PeriodNav label={tx("week_of", { date: formatDate(locale, weekStart) })} prevLabel={tx("prev_week")} nextLabel={tx("next_week")} currentLabel={tx("this_week")}
            onPrev={() => shift(-7)} onNext={() => shift(7)} onCurrent={() => setWeekStart(currentWeek)} nextDisabled={weekStart >= currentWeek} currentDisabled={weekStart === currentWeek} />
          {tab === "team" && (
            <div className={styles.dateField}>
              <FilterStatus tx={tx} value={teamStatus} onChange={setTeamStatus} />
            </div>
          )}
        </div>
      )}

      {tab !== "team" && <ResourceState state={mine.state} tx={tx} onRetry={mine.reload} loadingKey="loading" />}

      {tab === "week" && myWeek && (
        <>
          <div className={styles.kpis}>
            <Kpi label={tx("kpi_total")} value={formatHours(locale, myWeek.week.totalMinutes)} />
            <Kpi label={tx("kpi_billable")} value={formatHours(locale, myWeek.week.billableMinutes)} />
            <Kpi label={tx("kpi_days")} value={myWeek.week.daysLogged} />
            <Kpi label={tx("kpi_status")} value={<span className={badgeClass(WEEK_STATUS_TONE[myWeek.week.status])}>{tx(WEEK_STATUS_KEY[myWeek.week.status])}</span>} />
          </div>
          <WeekEditor key={weekSignature(myWeek)} data={myWeek} today={today} tx={tx} locale={locale}
            onSaved={(submitted) => {
              mine.reload();
              showToast?.(tx(submitted ? "submitted_title" : "saved_title"), tx(submitted ? "submitted_body" : "saved_body", { date: formatDate(locale, weekStart) }), "success");
            }} />
        </>
      )}

      {tab === "history" && mine.state.status === "ready" && (
        <HistoryPanel data={mine.state.data} tx={tx} locale={locale} onOpen={(start) => { setWeekStart(start); setTab("week"); }} />
      )}

      {tab === "team" && (
        <>
          <ResourceState state={team.state} tx={tx} onRetry={team.reload} loadingKey="loading" />
          {team.state.status === "ready" && (
            <TeamTimesheets data={team.state.data} tx={tx} locale={locale}
              onDecided={(name) => { team.reload(); showToast?.(tx("decision_done_title"), tx("decision_done_body", { name }), "success"); }} />
          )}
        </>
      )}
    </div>
  );
}

function FilterStatus({ tx, value, onChange }: { tx: Text; value: string; onChange: (value: string) => void }) {
  return (
    <FilledField as="select" compact label={tx("filter_status")} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{tx("filter_all")}</option>
      {TEAM_STATUSES.map((status) => <option key={status} value={status}>{tx(`status_${status}`)}</option>)}
    </FilledField>
  );
}

function HistoryPanel({ data, tx, locale, onOpen }: { data: MyWeek; tx: Text; locale: string; onOpen: (weekStart: string) => void }) {
  if (!data.viewer.employeeId) return <p className={styles.note}>{tx("no_employee")}</p>;
  if (data.history.length === 0) return <p className={styles.note}>{tx("empty_history")}</p>;
  return (
    <section className={styles.card} aria-labelledby="timesheet-history-title">
      <h3 id="timesheet-history-title" className={styles.cardTitle}>{tx("tab_history")}</h3>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{tx("col_week")}</th>
              <th scope="col" className={styles.num}>{tx("col_hours")}</th>
              <th scope="col" className={styles.num}>{tx("col_billable")}</th>
              <th scope="col" className={styles.num}>{tx("col_days")}</th>
              <th scope="col">{tx("col_status")}</th>
              <th scope="col"><span className={styles.srOnly}>{tx("col_actions")}</span></th>
            </tr>
          </thead>
          <tbody>
            {data.history.map((week) => {
              const status = weekStatus(week.statuses);
              return (
                <tr key={week.weekStart}>
                  <td>{tx("week_of", { date: formatDate(locale, week.weekStart) })}</td>
                  <td className={styles.num}>{formatHours(locale, week.totalMinutes)}</td>
                  <td className={styles.num}>{formatHours(locale, week.billableMinutes)}</td>
                  <td className={styles.num}>{week.daysLogged}</td>
                  <td><span className={badgeClass(WEEK_STATUS_TONE[status])}>{tx(WEEK_STATUS_KEY[status])}</span></td>
                  <td><button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={() => onOpen(week.weekStart)}>{tx("open_week")}</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
