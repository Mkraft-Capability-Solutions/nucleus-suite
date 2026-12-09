"use client";

import { useMemo, useState } from "react";
import { Plus, Send, Save, Trash2 } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import type { MyWeek } from "@/lib/timesheets/api-types";
import {
  BILLING_TYPES, DAY_MINUTES, hoursToMinutes, MAX_WEEK_ROWS, MINUTE_STEP, minutesToHours, weekIssues,
  type BillingType, type EntryStatus, type WeekRowInput,
} from "@/lib/timesheets/week";
import { ApiError, sendJson, useSubmitKey } from "../../workspaceHttp";
import styles from "../TimeTracking.module.css";
import { badgeClass, formatDate, formatHours, formatWeekday, type Text } from "../format";
import { ISSUE_KEY, projectLabel, SAVE_ERROR_KEY } from "./model";

type DraftRow = { uid: string; projectId: string; task: string; billing: BillingType; hours: string[]; locked: boolean; statuses: EntryStatus[] };

const STEP_HOURS = MINUTE_STEP / 60;
const MAX_HOURS = DAY_MINUTES / 60;
const BILLING_KEY: Record<BillingType, string> = { billable: "billing_billable", non_billable: "billing_non_billable" };
const STATUS_TONE: Partial<Record<EntryStatus, "ok" | "info" | "pending">> = { approved: "ok", submitted: "info", returned: "pending" };

function toDraft(week: MyWeek["week"]): DraftRow[] {
  return week.rows.map((row) => ({
    uid: row.key, projectId: row.projectId, task: row.task, billing: row.billing, locked: row.locked, statuses: row.statuses,
    hours: row.minutes.map((minutes) => (minutes > 0 ? String(minutesToHours(minutes)) : "")),
  }));
}

const cellMinutes = (value: string) => (value.trim() === "" ? 0 : hoursToMinutes(Number(value)));
const toInput = (row: DraftRow): WeekRowInput => ({ projectId: row.projectId, task: row.task, billing: row.billing, minutes: row.hours.map(cellMinutes) });

/**
 * The week grid editor. Rows are project + task + billing; cells are hours per day in quarter hours. Submitted and
 * approved rows are read-only. Save keeps the week as drafts; submit sends every draft of the week for approval.
 * One Idempotency-Key per logical save, reused on retry and renewed after an edit or a success.
 */
export default function WeekEditor({ data, today, tx, locale, onSaved }: {
  data: MyWeek; today: string; tx: Text; locale: string; onSaved: (submitted: boolean) => void;
}) {
  const initial = useMemo(() => toDraft(data.week), [data.week]);
  const [rows, setRows] = useState<DraftRow[]>(initial);
  const [notes, setNotes] = useState(data.week.notes ?? "");
  const [busy, setBusy] = useState<"save" | "submit" | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const submitKey = useSubmitKey();
  const { week, projects, taskSuggestions, viewer } = data;
  const canEdit = viewer.canWrite && viewer.employeeId !== null;
  const byId = new Map(projects.map((project) => [project.id, project]));

  const inputs = rows.map(toInput);
  const issues = weekIssues(inputs);
  const dayTotals = week.dates.map((_, day) => inputs.reduce((sum, row) => sum + (Number.isFinite(row.minutes[day]) ? row.minutes[day] ?? 0 : 0), 0));
  const weekTotal = dayTotals.reduce((sum, value) => sum + value, 0);
  const dirty = JSON.stringify(rows) !== JSON.stringify(initial) || notes !== (data.week.notes ?? "");
  const invalidCell = (row: number, day: number) => issues.some((issue) => issue.code === "invalid_minutes" && issue.row === row && issue.day === day);
  const issueText = [...new Set(issues.map((issue) => tx(ISSUE_KEY[issue.code], "day" in issue ? { day: formatWeekday(locale, week.dates[issue.day] ?? week.weekStart).weekday } : {})))];

  const edit = (uid: string, patch: Partial<DraftRow>) => {
    submitKey.reset();
    setServerError(null);
    setRows((current) => current.map((row) => (row.uid === uid ? { ...row, ...patch } : row)));
  };
  const addRow = () => {
    submitKey.reset();
    setRows((current) => [...current, { uid: crypto.randomUUID(), projectId: projects[0]?.id ?? "", task: "", billing: "billable", hours: Array<string>(week.dates.length).fill(""), locked: false, statuses: [] }]);
  };
  const removeRow = (uid: string) => {
    submitKey.reset();
    setRows((current) => current.filter((row) => row.uid !== uid));
  };

  const save = async (submit: boolean) => {
    if (busy || issues.length > 0) return;
    setBusy(submit ? "submit" : "save");
    setServerError(null);
    try {
      const payload = { weekStart: week.weekStart, submit, ...(notes.trim() ? { notes: notes.trim() } : {}), rows: inputs.filter((row) => row.projectId && row.task.trim() && row.minutes.some((value) => value > 0)) };
      await sendJson<MyWeek>("/api/v1/timesheets/week", { method: "POST", body: payload, idempotencyKey: submitKey.current() }, tx("save_failed"));
      submitKey.reset();
      onSaved(submit);
    } catch (error) {
      const key = error instanceof ApiError && error.code ? SAVE_ERROR_KEY[error.code] : undefined;
      setServerError(key ? tx(key) : error instanceof ApiError && error.message ? error.message : tx("save_failed"));
    } finally {
      setBusy(null);
    }
  };

  if (!viewer.employeeId) return <p className={styles.note}>{tx("no_employee")}</p>;

  return (
    <section className={styles.card} aria-labelledby="timesheet-week-title">
      <h3 id="timesheet-week-title" className={styles.cardTitle}>{tx("week_of", { date: formatDate(locale, week.weekStart, "long") })}</h3>
      {week.reasons.map((reason) => <p key={reason} className={`${styles.note} ${styles.noteWarn}`}>{tx("returned_note", { reason })}</p>)}
      {rows.some((row) => row.locked) && <p className={styles.note}>{tx("locked_note")}</p>}
      {projects.length === 0 && rows.length === 0 && <p className={styles.note}>{tx("no_projects")}</p>}
      {rows.length === 0 && projects.length > 0 && <p className={styles.note}>{tx("empty_week")}</p>}
      {rows.length > 0 && (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{tx("col_project")}</th>
                <th scope="col">{tx("col_task")}</th>
                <th scope="col">{tx("col_billing")}</th>
                {week.dates.map((date) => { const label = formatWeekday(locale, date); return <th key={date} scope="col" className={styles.dayHead}>{label.weekday}<small>{label.day}</small></th>; })}
                <th scope="col" className={styles.num}>{tx("col_total")}</th>
                <th scope="col"><span className={styles.srOnly}>{tx("col_actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const project = byId.get(row.projectId);
                const readOnly = row.locked || !canEdit;
                const rowTotal = toInput(row).minutes.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
                const listId = `timesheet-tasks-${row.uid}`;
                return (
                  <tr key={row.uid}>
                    <td className={styles.rowField}>
                      {readOnly ? <span>{projectLabel(project, tx("choose_project"))}</span> : (
                        <FilledField as="select" compact label={tx("col_project")} required value={row.projectId} onChange={(event) => edit(row.uid, { projectId: event.target.value })}>
                          <option value="">{tx("choose_project")}</option>
                          {projects.map((option) => <option key={option.id} value={option.id}>{projectLabel(option, option.id)}</option>)}
                        </FilledField>
                      )}
                    </td>
                    <td className={styles.rowField}>
                      {readOnly ? <span>{row.task}</span> : (
                        <>
                          <FilledField compact label={tx("col_task")} required value={row.task} maxLength={500} list={listId} onChange={(event) => edit(row.uid, { task: event.target.value })} />
                          <datalist id={listId}>{(taskSuggestions[row.projectId] ?? []).map((title) => <option key={title} value={title} />)}</datalist>
                        </>
                      )}
                      {row.statuses.filter((status) => STATUS_TONE[status]).map((status) => <span key={status} className={badgeClass(STATUS_TONE[status] ?? "neutral")}>{tx(`status_${status}`)}</span>)}
                    </td>
                    <td>
                      {readOnly ? <span>{tx(BILLING_KEY[row.billing])}</span> : (
                        <FilledField as="select" compact label={tx("col_billing")} value={row.billing} onChange={(event) => edit(row.uid, { billing: event.target.value as BillingType })}>
                          {BILLING_TYPES.map((billing) => <option key={billing} value={billing}>{tx(BILLING_KEY[billing])}</option>)}
                        </FilledField>
                      )}
                    </td>
                    {week.dates.map((date, day) => (
                      <td key={date} className={styles.num}>
                        <input type="number" inputMode="decimal" min={0} max={MAX_HOURS} step={STEP_HOURS} className={`${styles.cellInput} ${invalidCell(index, day) ? styles.cellInvalid : ""}`}
                          aria-label={tx("hours_for", { day: formatWeekday(locale, date).weekday, project: projectLabel(project, tx("choose_project")) })}
                          aria-invalid={invalidCell(index, day) || undefined}
                          value={row.hours[day] ?? ""} disabled={readOnly || date > today}
                          onChange={(event) => edit(row.uid, { hours: row.hours.map((value, at) => (at === day ? event.target.value : value)) })} />
                      </td>
                    ))}
                    <td className={styles.num}>{formatHours(locale, rowTotal)}</td>
                    <td>
                      {!readOnly && (
                        <button type="button" className={styles.iconBtn} onClick={() => removeRow(row.uid)} aria-label={tx("remove_row")} title={tx("remove_row")}>
                          <Trash2 size={16} aria-hidden="true" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>{tx("row_daily_total")}</td>
                {dayTotals.map((total, day) => <td key={week.dates[day]} className={styles.num}>{formatHours(locale, total)}</td>)}
                <td className={styles.num}>{formatHours(locale, weekTotal)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {canEdit && (
        <>
          <div className={styles.actions}>
            <button type="button" className={styles.btnSecondary} onClick={addRow} disabled={projects.length === 0 || rows.length >= MAX_WEEK_ROWS}>
              <Plus size={16} aria-hidden="true" />{tx("add_row")}
            </button>
          </div>
          <FilledField as="textarea" label={tx("notes")} hint={tx("notes_hint")} value={notes} maxLength={500} rows={2} onChange={(event) => { submitKey.reset(); setNotes(event.target.value); }} />
          {(issueText.length > 0 || serverError) && (
            <div className={styles.errorNote} role="alert">
              <ul className={styles.errorList}>{[...issueText, ...(serverError ? [serverError] : [])].map((message) => <li key={message}>{message}</li>)}</ul>
            </div>
          )}
          <div className={styles.formFooter}>
            <span className={styles.muted} aria-live="polite">{dirty ? tx("unsaved") : ""}</span>
            <div className={styles.formActions}>
              <button type="button" className={styles.btnSecondary} onClick={() => void save(false)} disabled={busy !== null || issues.length > 0 || !dirty}>
                <Save size={16} aria-hidden="true" />{busy === "save" ? tx("saving") : tx("save_draft")}
              </button>
              <button data-intent="success" type="button" className={styles.btnPrimary} onClick={() => void save(true)} disabled={busy !== null || issues.length > 0 || weekTotal === 0 || !rows.some((row) => !row.locked)}>
                <Send size={16} aria-hidden="true" />{busy === "submit" ? tx("saving") : tx("submit")}
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
