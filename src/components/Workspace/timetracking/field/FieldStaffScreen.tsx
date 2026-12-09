"use client";

import { Fragment, useState } from "react";
import { ChevronDown, ChevronUp, LogIn, LogOut, MapPin, Route, Users } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { useHRMS } from "@/context/HRMSContext";
import type { MyDay, TeamDay } from "@/lib/field-visits/api-types";
import type { FieldVisit, VisitAction } from "@/lib/field-visits/visits";
import { NavPageTitle } from "@/lib/nav-page-title";
import { useResource } from "../../attendance/useResource";
import styles from "../TimeTracking.module.css";
import { badgeClass, formatDuration, formatKm, formatTime, useScreenText, type Text } from "../format";
import { Kpi, ResourceState, Tabs } from "../shared";
import { NS, REASON_ACTION } from "./model";
import { CheckInDialog, CheckOutDialog, ReasonDialog } from "./VisitDialogs";
import VisitTable, { Location, type RowAction } from "./VisitTable";

type Tab = "day" | "team";
type Toast = (title: string, message: string, type?: "success" | "error" | "info" | "warning") => void;
type Pending = { kind: "check-in" } | { kind: "check-out"; visit: FieldVisit } | { kind: "reason"; visit: FieldVisit; action: Exclude<VisitAction, "check-out"> };

/**
 * Field staff (Time → Time tracking → Field staff). My day: check in at a client site with the device location,
 * check out with the outcome, and the day log with time on site and distance between sites. Team in the field: the
 * day of direct reports (or everyone, for the time office) with verify / flag review. Data: /api/v1/field-visits.
 */
export default function FieldStaffScreen() {
  const { tx, locale } = useScreenText(NS);
  const { showToast } = (useHRMS() ?? {}) as { showToast?: Toast };
  const [tab, setTab] = useState<Tab>("day");
  const [date, setDate] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const query = date ? `&date=${date}` : "";
  const mine = useResource<MyDay>(`/api/v1/field-visits?view=mine${query}`, tx("load_failed"));
  const day = mine.state.status === "ready" ? mine.state.data : null;
  const viewer = day?.viewer ?? null;
  const team = useResource<TeamDay>(tab === "team" && viewer?.canViewTeam ? `/api/v1/field-visits?view=team${query}` : null, tx("load_failed"));
  const [now] = useState(() => new Date());
  const openVisit = day?.visits.find((visit) => visit.id === day.summary.openVisitId) ?? null;
  const isToday = day ? day.date === day.today : true;

  const ownActions = (visit: FieldVisit): RowAction[] =>
    viewer?.canWrite && visit.status === "checked_in"
      ? [{ action: "check-out", label: tx("check_out"), tone: "primary" }, { action: "cancel", label: tx("cancel_visit"), tone: "danger" }]
      : [];
  const reviewActions = (visit: FieldVisit): RowAction[] => {
    if (!viewer?.canReview) return [];
    const actions: RowAction[] = [];
    if (visit.status === "completed" || visit.status === "flagged") actions.push({ action: "verify", label: tx("verify"), tone: "primary" });
    if (visit.status === "completed" || visit.status === "verified") actions.push({ action: "flag", label: tx("flag"), tone: "danger" });
    return actions;
  };
  const act = (visit: FieldVisit, action: VisitAction) => setPending(action === "check-out" ? { kind: "check-out", visit } : { kind: "reason", visit, action });
  const done = (titleKey: string, bodyKey: string | null, visit: FieldVisit) => {
    setPending(null);
    mine.reload();
    if (tab === "team") team.reload();
    showToast?.(tx(titleKey), bodyKey ? tx(bodyKey, { site: visit.siteName }) : visit.siteName, "success");
  };

  const tabs = [
    { id: "day" as const, label: tx("tab_day"), icon: <MapPin size={15} aria-hidden="true" /> },
    ...(viewer?.canViewTeam ? [{ id: "team" as const, label: tx("tab_team"), icon: <Users size={15} aria-hidden="true" /> }] : []),
  ];

  return (
    <div className={styles.screen}>
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <h2><NavPageTitle fallback={tx("title")} /></h2>
          <p>{tx("subtitle")}</p>
        </div>
        {tab === "day" && viewer?.canWrite && viewer.employeeId && isToday && !openVisit && (
          <div className={styles.actions}>
            <button type="button" className={styles.btnPrimary} onClick={() => setPending({ kind: "check-in" })}><LogIn size={16} aria-hidden="true" />{tx("check_in")}</button>
          </div>
        )}
      </div>

      <Tabs<Tab> tabs={tabs} active={tab} onChange={setTab} label={tx("title")} />

      <div className={styles.toolbar}>
        <div className={styles.dateField}>
          <FilledField type="date" compact label={tx("date")} value={date ?? day?.date ?? ""} max={day?.today} onChange={(event) => setDate(event.target.value || null)} />
        </div>
        <button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={() => setDate(null)} disabled={isToday}>{tx("today")}</button>
      </div>

      <ResourceState state={mine.state} tx={tx} onRetry={mine.reload} loadingKey="loading" />

      {tab === "day" && day && (
        !day.viewer.employeeId ? <p className={styles.note}>{tx("no_employee")}</p> : (
          <>
            {openVisit && (
              <div className={styles.openVisit} role="status">
                <span className={styles.inline}>
                  <MapPin size={22} aria-hidden="true" className={styles.openVisitIcon} />
                  <span>
                    <strong>{tx("current_visit")}</strong>
                    <span>{openVisit.clientName}</span>
                    <span className={styles.muted}>{openVisit.siteName}</span>
                    <span className={styles.muted}>{tx("open_since", { time: formatTime(locale, openVisit.checkInAt) ?? "" })}</span>
                  </span>
                </span>
                {viewer?.canWrite && (
                  <button type="button" className={styles.btnPrimary} onClick={() => setPending({ kind: "check-out", visit: openVisit })}><LogOut size={16} aria-hidden="true" />{tx("check_out")}</button>
                )}
              </div>
            )}
            <div className={styles.kpis}>
              <Kpi label={tx("kpi_visits")} value={day.summary.visits} />
              <Kpi label={tx("kpi_on_site")} value={formatDuration(locale, day.summary.onSiteMinutes)} />
              <Kpi label={tx("kpi_distance")} value={formatKm(locale, day.summary.distanceKm)} />
              <Kpi label={tx("kpi_open")} value={openVisit ? tx("open_since", { time: formatTime(locale, openVisit.checkInAt) ?? "" }) : tx("open_none")} />
            </div>
            <section className={styles.card} aria-labelledby="field-day-title">
              <h3 id="field-day-title" className={styles.cardTitle}><Route size={18} aria-hidden="true" />{tx("day_log")}</h3>
              {day.visits.length === 0 ? <p className={styles.note}>{tx("empty_day")}</p>
                : <VisitTable visits={day.visits} tx={tx} locale={locale} now={now} actionsFor={ownActions} onAction={act} />}
            </section>
          </>
        )
      )}

      {tab === "team" && (
        <>
          <ResourceState state={team.state} tx={tx} onRetry={team.reload} loadingKey="loading" />
          {team.state.status === "ready" && <TeamPanel data={team.state.data} tx={tx} locale={locale} now={now} expanded={expanded} onToggle={setExpanded} actionsFor={reviewActions} onAction={act} />}
        </>
      )}

      {pending?.kind === "check-in" && <CheckInDialog tx={tx} locale={locale} onClose={() => setPending(null)} onDone={(visit) => done("checked_in_title", "checked_in_body", visit)} />}
      {pending?.kind === "check-out" && <CheckOutDialog tx={tx} locale={locale} visit={pending.visit} onClose={() => setPending(null)} onDone={(visit) => done("checked_out_title", "checked_out_body", visit)} />}
      {pending?.kind === "reason" && (
        <ReasonDialog tx={tx} locale={locale} visit={pending.visit} action={pending.action} onClose={() => setPending(null)}
          onDone={(visit) => done(REASON_ACTION[pending.action].toast, pending.action === "cancel" ? null : "reviewed_body", visit)} />
      )}
    </div>
  );
}

function TeamPanel({ data, tx, locale, now, expanded, onToggle, actionsFor, onAction }: {
  data: TeamDay; tx: Text; locale: string; now: Date; expanded: string | null; onToggle: (id: string | null) => void;
  actionsFor: (visit: FieldVisit) => RowAction[]; onAction: (visit: FieldVisit, action: VisitAction) => void;
}) {
  return (
    <section className={styles.card} aria-labelledby="field-team-title">
      <h3 id="field-team-title" className={styles.cardTitle}><Users size={18} aria-hidden="true" />{tx("tab_team")}</h3>
      <p className={styles.muted}>{tx(data.scope === "all" ? "scope_all" : "scope_team")}</p>
      {data.members.length === 0 ? <p className={styles.note}>{tx("empty_team")}</p> : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{tx("col_employee")}</th>
                <th scope="col" className={styles.num}>{tx("kpi_visits")}</th>
                <th scope="col" className={styles.num}>{tx("kpi_on_site")}</th>
                <th scope="col" className={styles.num}>{tx("kpi_distance")}</th>
                <th scope="col">{tx("col_last_location")}</th>
                <th scope="col">{tx("col_status")}</th>
                <th scope="col"><span className={styles.srOnly}>{tx("col_actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {data.members.map((member) => {
                const open = expanded === member.employeeId;
                return (
                  <Fragment key={member.employeeId}>
                    <tr>
                      <td className={styles.memberName}><strong>{member.name}</strong>{member.employeeCode ? <span className={styles.muted}>{member.employeeCode}</span> : null}</td>
                      <td className={styles.num}>{member.summary.visits}</td>
                      <td className={styles.num}>{formatDuration(locale, member.summary.onSiteMinutes)}</td>
                      <td className={styles.num}>{formatKm(locale, member.summary.distanceKm)}</td>
                      <td>
                        <Location tx={tx} locale={locale} point={member.summary.lastLocation} />
                        {member.summary.lastLocation ? <div className={styles.muted}>{formatTime(locale, member.summary.lastLocation.at)}</div> : null}
                      </td>
                      <td>
                        {member.summary.openVisitId
                          ? <span className={badgeClass("info")}>{tx("status_checked_in")}</span>
                          : <span className={badgeClass("neutral")}>{tx("visits_count", { count: member.summary.completed })}</span>}
                      </td>
                      <td>
                        <button type="button" className={`${styles.btnSecondary} ${styles.small}`} aria-expanded={open} onClick={() => onToggle(open ? null : member.employeeId)}>
                          {open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}{tx(open ? "hide_details" : "show_details")}
                        </button>
                      </td>
                    </tr>
                    {open && (
                      <tr className={styles.detailRow}>
                        <td colSpan={7}><VisitTable visits={member.visits} tx={tx} locale={locale} now={now} actionsFor={actionsFor} onAction={onAction} /></td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
