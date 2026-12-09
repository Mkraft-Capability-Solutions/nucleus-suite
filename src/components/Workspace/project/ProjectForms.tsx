"use client";

import { type FormEvent } from "react";
import { Briefcase, FolderPlus, UserCheck } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, OptionalMark, Pill, type FootStatusValue } from "@/components/ui/dialog-kit";
import { useTranslation } from "@/context/I18nContext";
import { employeeLabel, type Employee, type Translate } from "../workspaceHttp";
import { AccentSwatches, MemberPicker, NS, priorityChoices, useProjectForm, visibilityChoices } from "./ProjectFormParts";
import { ProjectSummary, TaskSummary } from "./ProjectSummaries";
import { TASK_TAGS, type BoardProject } from "./types";

export { NS };

const focus = (id: string) => window.requestAnimationFrame(() => document.getElementById(id)?.focus());
const TASK_FIELD_ID: Record<string, string> = { title: "pv-task-title", projectId: "pv-task-project", assigneeEmployeeId: "pv-task-assignee", tag: "pv-task-tag", priority: "pv-task-priority", dueDate: "pv-task-due" };
const PROJECT_FIELD_ID: Record<string, string> = { title: "pv-proj-title", description: "pv-proj-desc", dueDate: "pv-proj-due", memberEmployeeIds: "pv-proj-member-search" };
const focusFirstOf = (ids: Record<string, string>) => (fields: Record<string, string>) => {
  const first = Object.keys(ids).find((key) => fields[key]);
  if (first) focus(ids[first] ?? "");
};

function foot(formError: string | null, blockText: string | null, ready: string | null, idle: string): FootStatusValue {
  if (formError) return { tone: "failed", text: formError };
  if (blockText) return { tone: "block", text: blockText };
  return ready ? { tone: "ready", text: ready } : { tone: "idle", text: idle };
}

/** Assign-task form: POST /api/v1/projects/tasks. Projects and assignees come from the loaded board and people list. */
export function TaskModal({ t, projects, people, initialProjectId, viewerEmployeeId, onClose, onCreated }: {
  t: Translate; projects: BoardProject[]; people: Employee[]; initialProjectId: string | null; viewerEmployeeId: string | null; onClose: () => void; onCreated: (title: string) => void;
}) {
  const { locale } = useTranslation();
  const { form, update, errors, setErrors, formError, busy, run } = useProjectForm({
    title: "", projectId: initialProjectId ?? projects[0]?.id ?? "", assigneeEmployeeId: viewerEmployeeId ?? "", tag: "dev" as string, priority: "medium" as string, dueDate: "",
  });
  const project = projects.find((p) => p.id === form.projectId) ?? null;
  const assignee = people.find((p) => p.id === form.assigneeEmployeeId) ?? null;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const local: Record<string, string> = {};
    if (form.title.trim().length < 3) local.title = t(`${NS}.err_task_title`, "Enter a task title of at least 3 characters.");
    if (!form.projectId) local.projectId = t(`${NS}.err_project`, "Choose a project.");
    if (Object.keys(local).length) { setErrors(local); focusFirstOf(TASK_FIELD_ID)(local); return; }
    void run("/api/v1/projects/tasks", { title: form.title.trim(), projectId: form.projectId, assigneeEmployeeId: form.assigneeEmployeeId || undefined, tag: form.tag, priority: form.priority, dueDate: form.dueDate || undefined },
      t(`${NS}.text_task_failed`, "The task could not be created."), () => onCreated(form.title.trim()), focusFirstOf(TASK_FIELD_ID));
  };
  const status = foot(formError, projects.length === 0 ? t(`${NS}.text_no_projects_option`, "No projects yet") : Object.keys(errors).length ? t(`${NS}.text_foot_fix`, "Fix the highlighted fields to continue.") : null,
    form.title.trim().length >= 3 && project ? (assignee
      ? t(`${NS}.text_foot_task_assigned`, "Adds “{title}” to {project} and assigns it to {name}.", { title: form.title.trim(), project: project.title, name: employeeLabel(assignee) })
      : t(`${NS}.text_foot_task_unassigned`, "Adds “{title}” to {project} as an unassigned task.", { title: form.title.trim(), project: project.title })) : null,
    t(`${NS}.text_foot_task_idle`, "Name the task and choose its project to add it to the board."));
  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy="pv-modal-title" busy={busy}>
      <DialogFrame titleId="pv-modal-title" icon={UserCheck} hue={4} onSubmit={submit} onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")} closeDisabled={busy} status={status}
        title={t(`${NS}.text_assign_task`, "Assign new task")} subtitle={t(`${NS}.text_assign_subtitle`, "Delegate sprint deliverables to pod members or engineering leads.")}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={UserCheck} busy={busy} disabled={projects.length === 0}>{busy ? t(`${NS}.text_saving`, "Saving…") : t(`${NS}.text_confirm_assignment`, "Confirm assignment")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t(`${NS}.text_task_preview`, "Task preview")}
          aside={<TaskSummary title={form.title} project={project} assignee={assignee} tag={form.tag} priority={form.priority} dueDate={form.dueDate} t={t} locale={locale} />}>
          {formError ? <InlineError message={formError} /> : null}
          <DialogSection id="pv-task-what-head" step={1} done={form.title.trim().length >= 3} title={t(`${NS}.text_task_what`, "The deliverable")}>
            <FilledField id="pv-task-title" required label={t(`${NS}.text_task_title`, "Task deliverable title")} value={form.title} maxLength={200} onChange={(e) => update("title", e.target.value)} error={errors.title} />
            <DialogGrid columns={2}>
              <FilledField as="select" id="pv-task-project" required label={t(`${NS}.text_project`, "Project")} value={form.projectId} onChange={(e) => update("projectId", e.target.value)} error={errors.projectId}>
                {projects.length === 0 && <option value="">{t(`${NS}.text_no_projects_option`, "No projects yet")}</option>}
                {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </FilledField>
              <FilledField as="select" id="pv-task-tag" required label={t(`${NS}.text_tag`, "Domain / tag")} value={form.tag} onChange={(e) => update("tag", e.target.value)} error={errors.tag}>
                {TASK_TAGS.map((tag) => <option key={tag} value={tag}>{t(`${NS}.tag_${tag}`, tag)}</option>)}
              </FilledField>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="pv-task-priority-head" step={2} done title={t(`${NS}.text_priority`, "Priority")}>
            <ChoiceCards name="pv-task-priority" size="sm" options={priorityChoices(t)} value={form.priority} firstId="pv-task-priority" onChange={(value) => update("priority", value)} labelledBy="pv-task-priority-head" />
          </DialogSection>
          <DialogSection id="pv-task-who-head" step={3} done={Boolean(form.assigneeEmployeeId)} title={t(`${NS}.text_task_who`, "Owner and deadline")}>
            <DialogGrid columns={2}>
              <FilledField as="select" id="pv-task-assignee" label={t(`${NS}.text_assignee`, "Assignee (employee)")} value={form.assigneeEmployeeId} onChange={(e) => update("assigneeEmployeeId", e.target.value)} error={errors.assigneeEmployeeId}>
                <option value="">{t(`${NS}.text_unassigned`, "Unassigned")}</option>
                {people.map((p) => <option key={p.id} value={p.id}>{employeeLabel(p)}{p.designation ? ` — ${p.designation}` : ""}</option>)}
              </FilledField>
              <FilledField id="pv-task-due" type="date" label={<>{t(`${NS}.text_due_date`, "Due date")} <OptionalMark>{t(`${NS}.text_optional`, "(optional)")}</OptionalMark></>} value={form.dueDate} onChange={(e) => update("dueDate", e.target.value)} error={errors.dueDate} />
            </DialogGrid>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

/** Create-project form: POST /api/v1/projects with pod members as employee ids. */
export function ProjectModal({ t, people, onClose, onCreated }: { t: Translate; people: Employee[]; onClose: () => void; onCreated: (title: string) => void }) {
  const { locale } = useTranslation();
  const { form, update, errors, setErrors, formError, busy, run } = useProjectForm({
    title: "", description: "", dueDate: "", accent: "signal" as string, visibility: "team" as string, memberEmployeeIds: [] as string[],
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    if (form.title.trim().length < 3) { setErrors({ title: t(`${NS}.err_project_title`, "Enter a project title of at least 3 characters.") }); focus("pv-proj-title"); return; }
    void run("/api/v1/projects", { title: form.title.trim(), description: form.description.trim() || undefined, dueDate: form.dueDate || undefined, accent: form.accent, visibility: form.visibility, memberEmployeeIds: form.memberEmployeeIds },
      t(`${NS}.text_project_failed`, "The project could not be created."), () => onCreated(form.title.trim()), focusFirstOf(PROJECT_FIELD_ID));
  };
  const toggle = (id: string) => update("memberEmployeeIds", form.memberEmployeeIds.includes(id) ? form.memberEmployeeIds.filter((m) => m !== id) : [...form.memberEmployeeIds, id]);
  const status = foot(formError, Object.keys(errors).length ? t(`${NS}.text_foot_fix`, "Fix the highlighted fields to continue.") : null,
    form.title.trim().length >= 3 ? t(`${NS}.text_foot_project`, "Creates “{title}” with {count, plural, =0 {no pod members yet} one {# pod member} other {# pod members}}.", { title: form.title.trim(), count: form.memberEmployeeIds.length }) : null,
    t(`${NS}.text_foot_project_idle`, "Give the project a title to create it."));
  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy="pv-modal-title" busy={busy}>
      <DialogFrame titleId="pv-modal-title" icon={Briefcase} hue={2} onSubmit={submit} onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")} closeDisabled={busy} status={status}
        title={t(`${NS}.text_create_project_title`, "Create new sprint project")} subtitle={t(`${NS}.text_create_project_subtitle`, "Define milestones, configure team access boundaries, and set the delivery timeline.")}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={FolderPlus} busy={busy}>{busy ? t(`${NS}.text_saving`, "Saving…") : t(`${NS}.text_create_project`, "Create project")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t(`${NS}.text_project_preview`, "Project preview")}
          aside={<ProjectSummary title={form.title} description={form.description} dueDate={form.dueDate} accent={form.accent} visibility={form.visibility} members={form.memberEmployeeIds} people={people} t={t} locale={locale} />}>
          {formError ? <InlineError message={formError} /> : null}
          <DialogSection id="pv-proj-basics-head" step={1} done={form.title.trim().length >= 3} title={t(`${NS}.text_project_basics`, "Project")}>
            <FilledField id="pv-proj-title" required label={t(`${NS}.text_project_title`, "Project title")} value={form.title} maxLength={150} onChange={(e) => update("title", e.target.value)} error={errors.title} />
            <FilledField as="textarea" id="pv-proj-desc" rows={2} label={<>{t(`${NS}.text_project_scope`, "Project objective / scope")} <OptionalMark>{t(`${NS}.text_optional`, "(optional)")}</OptionalMark></>} value={form.description} maxLength={1000} onChange={(e) => update("description", e.target.value)} error={errors.description} />
            <DialogGrid columns={2}>
              <FilledField id="pv-proj-due" type="date" label={<>{t(`${NS}.text_target_due`, "Target due date")} <OptionalMark>{t(`${NS}.text_optional`, "(optional)")}</OptionalMark></>} value={form.dueDate} onChange={(e) => update("dueDate", e.target.value)} error={errors.dueDate} />
              <AccentSwatches value={form.accent} onChange={(accent) => update("accent", accent)} t={t} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="pv-proj-vis-head" step={2} done title={t(`${NS}.text_visibility`, "Who can see this project?")}>
            <ChoiceCards name="pv-proj-vis" options={visibilityChoices(t)} value={form.visibility} firstId="pv-proj-vis" onChange={(value) => update("visibility", value)} labelledBy="pv-proj-vis-head" />
          </DialogSection>
          <DialogSection id="pv-proj-members-head" step={3} done={form.memberEmployeeIds.length > 0} title={t(`${NS}.text_pod_members`, "Initial pod members")}
            action={<Pill tone={form.memberEmployeeIds.length > 0 ? "ok" : "neutral"}>{t(`${NS}.text_member_count`, "{count, plural, =0 {No one selected} one {# member selected} other {# members selected}}", { count: form.memberEmployeeIds.length })}</Pill>}>
            <MemberPicker people={people} selected={form.memberEmployeeIds} onToggle={toggle} locale={locale} t={t} />
            {errors.memberEmployeeIds ? <InlineError message={errors.memberEmployeeIds} /> : null}
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
