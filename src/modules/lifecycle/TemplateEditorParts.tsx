"use client";

import { ArrowDown, ArrowUp, Circle, ListChecks, Plus, Trash2 } from "lucide-react";
import {
  CheckList, DialogButton, DialogGrid, DialogSection, EmptyState, FactList, Hint, InlineError, StatTiles, SummaryHeadline, Timeline,
} from "@/components/ui/dialog-kit";
import { FilledField } from "@/components/Common/FilledField";
import type { TaskOwner, TemplateTask } from "./data";
import { TEMPLATE_CODE_MAX, TEMPLATE_NAME_MAX, TEMPLATE_TASKS_MAX, TEMPLATE_TITLE_MAX } from "./format";
import styles from "./LifecycleDialogs.module.css";

type Tr = (key: string, params?: Record<string, string | number>) => string;

export function DetailsStep({ tr, isNew, code, name, error, onCode, onName }: {
  tr: Tr; isNew: boolean; code: string; name: string; error: (key: string) => string | null; onCode: (value: string) => void; onName: (value: string) => void;
}) {
  return (
    <DialogSection id="tpl-details-heading" step={1} done={Boolean(name.trim()) && (!isNew || Boolean(code.trim()))} title={tr("details_heading")} description={tr("editor_description")}>
      <DialogGrid columns={2}>
        <FilledField id="tpl-code" label={tr("field_code")} required={isNew} error={error("code")} hint={isNew ? tr("code_hint") : tr("code_locked")}
          maxLength={TEMPLATE_CODE_MAX} value={code} disabled={!isNew} onChange={(event) => onCode(event.target.value)} />
        <FilledField id="tpl-name" label={tr("field_name")} required error={error("name")} maxLength={TEMPLATE_NAME_MAX} value={name} onChange={(event) => onName(event.target.value)} />
      </DialogGrid>
    </DialogSection>
  );
}

export function StepsStep({ tr, tasks, owners, ownersLoading, ownersFailed, ownerLabel, error, onUpdate, onMove, onRemove, onAdd }: {
  tr: Tr; tasks: TemplateTask[]; owners: TaskOwner[]; ownersLoading: boolean; ownersFailed: boolean; ownerLabel: (code: string) => string;
  error: string | null; onUpdate: (position: number, patch: Partial<TemplateTask>) => void; onMove: (position: number, delta: number) => void;
  onRemove: (position: number) => void; onAdd: () => void;
}) {
  return (
    <DialogSection id="tpl-steps-heading" step={2} done={tasks.length > 0 && !error} title={tr("steps_legend")} description={tr("steps_hint")}
      action={<DialogButton variant="ghost" icon={Plus} onClick={onAdd} disabled={tasks.length >= TEMPLATE_TASKS_MAX}>{tr("add_step")}</DialogButton>}>
      {error && <InlineError message={error} />}
      {tasks.length === 0 ? (
        <EmptyState icon={ListChecks} title={tr("steps_empty")} action={<DialogButton icon={Plus} onClick={onAdd}>{tr("add_step")}</DialogButton>} />
      ) : (
        <ol className={styles.stepRows}>
          {tasks.map((task, position) => (
            <li key={position} className={styles.stepRow}>
              <span className={styles.stepNumber} aria-hidden="true">{position + 1}</span>
              <FilledField compact id={`tpl-step-${position}-title`} label={tr("step_title_aria", { number: position + 1 })} maxLength={TEMPLATE_TITLE_MAX}
                value={task.title} onChange={(event) => onUpdate(position, { title: event.target.value })} />
              <FilledField as="select" compact id={`tpl-step-${position}-owner`} label={tr("step_owner_aria", { number: position + 1 })} value={task.owner}
                onChange={(event) => onUpdate(position, { owner: event.target.value })}>
                <option value="">{ownersLoading ? tr("owners_loading") : ownersFailed ? tr("owners_failed") : tr("owner_select")}</option>
                {[...owners, ...(task.owner && !owners.some((owner) => owner.code === task.owner) ? [{ code: task.owner, name: ownerLabel(task.owner) }] : [])]
                  .map((owner) => <option key={owner.code} value={owner.code}>{owner.name}</option>)}
              </FilledField>
              <label className={styles.check}>
                <input type="checkbox" checked={task.required} onChange={(event) => onUpdate(position, { required: event.target.checked })} />{tr("required")}
              </label>
              <span className={styles.iconButtons}>
                <button type="button" className={styles.iconButton} aria-label={tr("move_up")} title={tr("move_up")} disabled={position === 0} onClick={() => onMove(position, -1)}><ArrowUp size={16} aria-hidden="true" /></button>
                <button type="button" className={styles.iconButton} aria-label={tr("move_down")} title={tr("move_down")} disabled={position === tasks.length - 1} onClick={() => onMove(position, 1)}><ArrowDown size={16} aria-hidden="true" /></button>
                <button type="button" className={styles.iconButton} data-danger="true" aria-label={tr("remove_step")} title={tr("remove_step")} onClick={() => onRemove(position)}><Trash2 size={16} aria-hidden="true" /></button>
              </span>
            </li>
          ))}
        </ol>
      )}
      <Hint>{tr("steps_limit", { count: tasks.length, max: TEMPLATE_TASKS_MAX })}</Hint>
    </DialogSection>
  );
}

export function ReviewStep({ tr, code, name, tasks, ownerName }: { tr: Tr; code: string; name: string; tasks: TemplateTask[]; ownerName: (code: string) => string }) {
  const required = tasks.filter((task) => task.required).length;
  return (
    <DialogSection id="tpl-review-heading" step={3} done title={tr("review_heading")} description={tr("review_hint", { count: tasks.length })}>
      <FactList items={[
        { id: "name", label: tr("field_name"), value: name.trim() },
        ...(code.trim() ? [{ id: "code", label: tr("field_code"), value: code.trim().toUpperCase() }] : []),
      ]} />
      <CheckList label={tr("review_checks")} items={[
        { id: "owners", severity: "ok", text: tr("review_check_owners") },
        { id: "required", severity: required > 0 ? "ok" : "warn", text: tr("review_check_required", { count: required }) },
      ]} />
      <Timeline label={tr("steps_legend")} items={tasks.map((task, position) => ({
        id: `${position}`, state: "pending", icon: Circle, title: task.title,
        meta: task.required ? ownerName(task.owner) : `${ownerName(task.owner)} · ${tr("optional")}`,
      }))} />
    </DialogSection>
  );
}

/** Live preview beside every step: what the checklist will look like for a joiner. */
export function ChecklistPreview({ tr, code, name, tasks, ownerName }: { tr: Tr; code: string; name: string; tasks: TemplateTask[]; ownerName: (code: string) => string }) {
  const required = tasks.filter((task) => task.required).length;
  const owners = new Set(tasks.map((task) => task.owner).filter(Boolean)).size;
  return (
    <>
      <SummaryHeadline eyebrow={tr("preview_eyebrow")} value={name.trim() || tr("preview_unnamed")} caption={code.trim() ? code.trim().toUpperCase() : undefined} />
      <StatTiles items={[
        { id: "steps", label: tr("steps_legend"), value: String(tasks.length) },
        { id: "required", label: tr("required"), value: String(required), tone: "ok" },
        { id: "owners", label: tr("preview_owners"), value: String(owners) },
      ]} />
      {tasks.length === 0 ? <EmptyState icon={ListChecks} title={tr("preview_empty")} /> : (
        <Timeline label={tr("preview_label")} items={tasks.map((task, position) => ({
          id: `${position}`, state: "pending", icon: Circle,
          title: task.title.trim() || tr("preview_untitled", { number: position + 1 }),
          meta: `${task.owner ? ownerName(task.owner) : tr("owner_select")}${task.required ? "" : ` · ${tr("optional")}`}`,
        }))} />
      )}
    </>
  );
}
