"use client";

import { Fragment, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, RotateCcw, XCircle } from "lucide-react";
import type { TeamMemberWeek, TeamWeek } from "@/lib/timesheets/api-types";
import type { Decision } from "@/lib/timesheets/week";
import styles from "../TimeTracking.module.css";
import { badgeClass, formatDate, formatHours, formatWeekday, type Text } from "../format";
import { projectLabel, WEEK_STATUS_KEY, WEEK_STATUS_TONE } from "./model";
import TimesheetDecisionDialog from "./TimesheetDecisionDialog";

const DECIDABLE = new Set(["submitted", "partial"]);
const BILLING_KEY = { billable: "billing_billable", non_billable: "billing_non_billable" } as const;

/** Team week: one row per employee with totals and status, details on demand, and the approval decision. */
export default function TeamTimesheets({ data, tx, locale, onDecided }: { data: TeamWeek; tx: Text; locale: string; onDecided: (name: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [pending, setPending] = useState<{ member: TeamMemberWeek; decision: Decision } | null>(null);
  const projects = new Map(data.projects.map((project) => [project.id, project]));
  const awaiting = data.members.filter((member) => DECIDABLE.has(member.status)).length;

  return (
    <section className={styles.card} aria-labelledby="timesheet-team-title">
      <h3 id="timesheet-team-title" className={styles.cardTitle}>{tx("week_of", { date: formatDate(locale, data.weekStart, "long") })}</h3>
      <p className={styles.muted}>{tx(data.scope === "all" ? "scope_all" : "scope_team")} {data.viewer.canApprove ? tx("pending_count", { count: awaiting }) : ""}</p>
      {data.members.length === 0 ? <p className={styles.note}>{tx("empty_team")}</p> : (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{tx("col_employee")}</th>
                <th scope="col" className={styles.num}>{tx("col_hours")}</th>
                <th scope="col" className={styles.num}>{tx("col_billable")}</th>
                <th scope="col" className={styles.num}>{tx("col_days")}</th>
                <th scope="col">{tx("col_status")}</th>
                <th scope="col">{tx("col_actions")}</th>
              </tr>
            </thead>
            <tbody>
              {data.members.map((member) => {
                const expanded = open === member.employeeId;
                return (
                  <Fragment key={member.employeeId}>
                    <tr>
                      <td className={styles.memberName}><strong>{member.name}</strong>{member.employeeCode ? <span className={styles.muted}>{member.employeeCode}</span> : null}</td>
                      <td className={styles.num}>{formatHours(locale, member.totalMinutes)}</td>
                      <td className={styles.num}>{formatHours(locale, member.billableMinutes)}</td>
                      <td className={styles.num}>{member.daysLogged}</td>
                      <td><span className={badgeClass(WEEK_STATUS_TONE[member.status])}>{tx(WEEK_STATUS_KEY[member.status])}</span></td>
                      <td>
                        <div className={styles.actions}>
                          <button type="button" className={`${styles.btnSecondary} ${styles.small}`} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : member.employeeId)}>
                            {expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}{tx(expanded ? "hide_details" : "show_details")}
                          </button>
                          {data.viewer.canApprove && DECIDABLE.has(member.status) && (
                            <>
                              <button data-intent="success" type="button" className={`${styles.btnPrimary} ${styles.small}`} onClick={() => setPending({ member, decision: "approve" })}><CheckCircle2 size={14} aria-hidden="true" />{tx("approve")}</button>
                              <button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={() => setPending({ member, decision: "return" })}><RotateCcw size={14} aria-hidden="true" />{tx("return")}</button>
                              <button type="button" className={`${styles.btnDanger} ${styles.small}`} onClick={() => setPending({ member, decision: "reject" })}><XCircle size={14} aria-hidden="true" />{tx("reject")}</button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className={styles.detailRow}>
                        <td colSpan={6}>
                          <div className={styles.tableWrap}>
                            <table className={styles.table}>
                              <thead>
                                <tr>
                                  <th scope="col">{tx("col_project")}</th>
                                  <th scope="col">{tx("col_task")}</th>
                                  <th scope="col">{tx("col_billing")}</th>
                                  {data.dates.map((date) => <th key={date} scope="col" className={styles.dayHead}>{formatWeekday(locale, date).weekday}</th>)}
                                  <th scope="col" className={styles.num}>{tx("col_total")}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {member.rows.map((row) => (
                                  <tr key={row.key}>
                                    <td>{projectLabel(projects.get(row.projectId), row.projectId)}</td>
                                    <td>{row.task}</td>
                                    <td>{tx(BILLING_KEY[row.billing])}</td>
                                    {row.minutes.map((minutes, day) => <td key={data.dates[day]} className={styles.num}>{minutes > 0 ? formatHours(locale, minutes) : ""}</td>)}
                                    <td className={styles.num}>{formatHours(locale, row.totalMinutes)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {pending && (
        <TimesheetDecisionDialog tx={tx} locale={locale} weekStart={data.weekStart} member={pending.member} decision={pending.decision} projects={projects}
          onClose={() => setPending(null)} onDone={() => { const name = pending.member.name; setPending(null); onDecided(name); }} />
      )}
    </section>
  );
}
