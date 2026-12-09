"use client";

import { CalendarClock, ListTodo, Sparkles } from "lucide-react";
import { Callout, CheckList, EmptyState, Eyebrow, FactList, PersonChip, Pill, StatTiles, initials, type CheckItem } from "@/components/ui/dialog-kit";
import { employeeLabel, type Employee, type Translate } from "../workspaceHttp";
import { NS, PreviewHead, accentClass, accentLabel, priorityTone, visibilityLabel } from "./ProjectFormParts";
import { TASK_COLUMNS, type BoardProject } from "./types";
import styles from "./ProjectForms.module.css";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const COLUMN_LABEL: Record<(typeof TASK_COLUMNS)[number], [string, string]> = { todo: ["col_todo", "To do"], inprogress: ["col_inprogress", "In progress"], review: ["col_review", "Review"], done: ["col_done", "Done"] };

/** Calendar days from today (viewer's calendar) to a YYYY-MM-DD date. */
function daysFromToday(iso: string): number | null {
  if (!ISO.test(iso)) return null;
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const due = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(due) ? null : Math.round((due - today) / 86_400_000);
}

function formatDay(iso: string, locale: string | undefined): string | null {
  if (!ISO.test(iso)) return null;
  return new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}

function dueText(iso: string, locale: string | undefined, t: Translate): string {
  const date = formatDay(iso, locale);
  const days = daysFromToday(iso);
  if (!date || days === null) return t(`${NS}.text_no_due_date`, "No due date");
  return t(`${NS}.text_due_relative`, "{date} · {days, plural, =0 {today} one {in # day} other {in # days}}", { date, days: Math.max(days, 0) });
}

function dueChecks(iso: string, t: Translate): CheckItem[] {
  const days = daysFromToday(iso);
  return days !== null && days < 0 ? [{ id: "past", severity: "warn", text: t(`${NS}.text_due_past`, "The due date is in the past.") }] : [];
}

export function ProjectSummary({ title, description, dueDate, accent, visibility, members, people, t, locale }: {
  title: string; description: string; dueDate: string; accent: string; visibility: string; members: string[]; people: Employee[]; t: Translate; locale: string | undefined;
}) {
  const chosen = people.filter((person) => members.includes(person.id));
  const checks: CheckItem[] = [...dueChecks(dueDate, t)];
  if (title.trim().length > 0 && title.trim().length < 3) checks.push({ id: "title", severity: "block", text: t(`${NS}.err_project_title`, "Enter a project title of at least 3 characters.") });
  if (visibility === "private") checks.push({ id: "private", severity: "info", text: t(`${NS}.visibility_private_hint`, "Only you and administrators see it.") });
  checks.push({ id: "rule", severity: "info", text: t(`${NS}.text_assignment_rule_body`, "An employee assigned a task can see its project even if they are not a pod member.") });
  return (
    <>
      <div className={`${styles.preview} ${accentClass(accent)}`}>
        <PreviewHead eyebrow={accentLabel(accent, t)} title={title.trim()} placeholder={t(`${NS}.text_project_title`, "Project title")} />
        {description.trim() ? <p className={styles.previewText} title={description.trim()}>{description.trim()}</p> : null}
        <div className={styles.pills}>
          <Pill tone={visibility === "private" ? "warn" : visibility === "all" ? "ok" : "info"}>{visibilityLabel(visibility, t)}</Pill>
          <Pill icon={CalendarClock} tone="neutral">{dueText(dueDate, locale, t)}</Pill>
        </div>
        {chosen.length > 0 ? (
          <div className={styles.avatars} aria-label={t(`${NS}.text_pod_members`, "Initial pod members")}>
            {chosen.map((person) => <span key={person.id} className={styles.memberAvatar} title={employeeLabel(person)}>{initials([person.firstName, person.lastName].filter(Boolean).join(" ") || employeeLabel(person), locale)}</span>)}
          </div>
        ) : null}
      </div>
      <StatTiles items={[
        { id: "members", label: t(`${NS}.text_pod_members`, "Initial pod members"), value: String(chosen.length) },
      ]} />
      <CheckList items={checks} label={t(`${NS}.text_checks`, "Checks")} />
    </>
  );
}

export function TaskSummary({ title, project, assignee, tag, priority, dueDate, t, locale }: {
  title: string; project: BoardProject | null; assignee: Employee | null; tag: string; priority: string; dueDate: string; t: Translate; locale: string | undefined;
}) {
  const checks: CheckItem[] = [...dueChecks(dueDate, t)];
  if (project && project.dueDate && ISO.test(dueDate) && dueDate > project.dueDate) {
    checks.push({ id: "after", severity: "warn", text: t(`${NS}.text_due_after_project`, "Due after the project's target date ({date}).", { date: formatDay(project.dueDate, locale) ?? project.dueDate }) });
  }
  if (!assignee) checks.push({ id: "unassigned", severity: "info", text: t(`${NS}.text_unassigned_hint`, "Unassigned tasks wait in To do until someone picks them up.") });
  return (
    <>
      <div className={`${styles.preview} ${accentClass(project?.accent ?? "signal")}`}>
        <PreviewHead icon={ListTodo} eyebrow={project?.title ?? t(`${NS}.text_no_projects_option`, "No projects yet")} title={title.trim()} placeholder={t(`${NS}.text_task_title`, "Task deliverable title")} />
        <div className={styles.pills}>
          <Pill tone="neutral">{t(`${NS}.tag_${tag}`, tag)}</Pill>
          <Pill tone={priorityTone(priority)}>{t(`${NS}.priority_${priority}`, priority)}</Pill>
          <Pill icon={CalendarClock} tone="neutral">{dueText(dueDate, locale, t)}</Pill>
        </div>
      </div>
      <Eyebrow>{t(`${NS}.text_assignee`, "Assignee (employee)")}</Eyebrow>
      {assignee ? (
        <PersonChip label={t(`${NS}.text_assignee`, "Assignee (employee)")} name={[assignee.firstName, assignee.lastName].filter(Boolean).join(" ") || employeeLabel(assignee)} meta={[assignee.employeeCode, assignee.designation, assignee.department]} locale={locale} />
      ) : (
        <EmptyState icon={ListTodo} title={t(`${NS}.text_unassigned`, "Unassigned")} />
      )}
      {project ? (
        <>
          <Eyebrow>{t(`${NS}.text_project_load`, "Tasks already on {project}", { project: project.title })}</Eyebrow>
          <StatTiles items={TASK_COLUMNS.map((column) => ({ id: column, label: t(`${NS}.${COLUMN_LABEL[column][0]}`, COLUMN_LABEL[column][1]), value: String(project.taskCounts[column]) }))} />
          <FactList items={[{ id: "members", label: t(`${NS}.text_pod_members`, "Initial pod members"), value: String(project.members.length) }]} />
        </>
      ) : null}
      <Callout tone="info" icon={Sparkles} title={t(`${NS}.text_assignment_rule`, "Assignment rule:")}>{t(`${NS}.text_assignment_rule_body`, "An employee assigned a task can see its project even if they are not a pod member.")}</Callout>
      {checks.length > 0 ? <CheckList items={checks} label={t(`${NS}.text_checks`, "Checks")} /> : null}
    </>
  );
}
