"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight, Check, ListChecks } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, InlineError, KitDialog, WizardRail, type FootStatusValue, type RailStep } from "@/components/ui/dialog-kit";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useLc, useNotify, useOwnerLabel } from "./shared";
import { createTemplate, updateTemplate, useTaskOwners, type Template, type TemplateTask } from "./data";
import { validateTemplateDetails, validateTemplateSteps, withUniqueKeys } from "./format";
import { ChecklistPreview, DetailsStep, ReviewStep, StepsStep } from "./TemplateEditorParts";

type Step = "details" | "steps" | "review";
const WIZARD: readonly Step[] = ["details", "steps", "review"];

/**
 * The onboarding checklist builder as a wizard (details → steps → review) with a live preview of the checklist a
 * joiner will get. Writes POST /api/v1/onboarding/templates (new) or PATCH /api/v1/onboarding/templates/:id (edit).
 */
export function TemplateEditor({ template, onClose, onSaved }: { template: Template | null; onClose: () => void; onSaved: () => void }) {
  const { tr } = useLc("templates");
  const ownerLabel = useOwnerLabel();
  const notify = useNotify();
  const owners = useTaskOwners();
  const ownerOptions = owners.data ?? [];
  const ownerName = (code: string) => ownerOptions.find((owner) => owner.code === code)?.name ?? ownerLabel(code);
  const [step, setStep] = useState<Step>("details");
  const [code, setCode] = useState(template?.attributes.code ?? "");
  const [name, setName] = useState(template?.attributes.name ?? "");
  const [tasks, setTasks] = useState<TemplateTask[]>(() => (template?.attributes.tasks ?? []).map((task, index) => ({
    key: task.key ?? task.code ?? `step-${index + 1}`, title: task.title ?? "", required: task.required ?? true, owner: task.owner ?? "",
  })));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const index = WIZARD.indexOf(step);
  const isNew = !template;
  const update = (position: number, patch: Partial<TemplateTask>) => setTasks((list) => list.map((task, at) => (at === position ? { ...task, ...patch } : task)));
  const move = (position: number, delta: number) => setTasks((list) => {
    const next = [...list];
    const [item] = next.splice(position, 1);
    if (item) next.splice(position + delta, 0, item);
    return next;
  });
  const error = (key: string) => (errors[key] ? tr(errors[key]) : null);
  const focus = (found: Record<string, string>) => {
    const untitled = tasks.findIndex((task) => !task.title.trim());
    const unowned = tasks.findIndex((task) => !task.owner.trim());
    const target = found.code ? "tpl-code" : found.name ? "tpl-name"
      : untitled >= 0 ? `tpl-step-${untitled}-title` : unowned >= 0 ? `tpl-step-${unowned}-owner` : null;
    if (target) window.requestAnimationFrame(() => document.getElementById(target)?.focus());
  };

  function next() {
    const found = step === "details" ? validateTemplateDetails({ code, name }, isNew) : step === "steps" ? validateTemplateSteps(tasks) : {};
    setErrors(found);
    if (Object.keys(found).length === 0) setStep(WIZARD[index + 1] ?? "review");
    else focus(found);
  }

  async function save() {
    const found = { ...validateTemplateDetails({ code, name }, isNew), ...validateTemplateSteps(tasks) };
    setErrors(found);
    if (Object.keys(found).length) {
      setStep(found.code || found.name ? "details" : "steps");
      focus(found);
      return;
    }
    const clean = withUniqueKeys(tasks);
    setSaving(true);
    setFailure(null);
    try {
      if (template) await updateTemplate(template.id, { name: name.trim(), tasks: clean });
      else await createTemplate({ code: code.trim().toUpperCase(), name: name.trim(), tasks: clean });
      notify.success(template ? tr("toast_saved") : tr("toast_created"), name.trim());
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const rail: RailStep[] = WIZARD.map((id, position) => ({
    id, label: tr(`wizard_${id}`),
    state: id === step ? "current" : position < index ? ((id === "details" && (errors.code || errors.name)) || (id === "steps" && errors.tasks) ? "error" : "done") : "todo",
  }));
  const firstError = Object.values(errors)[0];
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : firstError ? { tone: "block", text: tr(firstError) }
      : step === "details" ? { tone: "idle", text: tr("foot_details") }
        : step === "steps" ? { tone: tasks.length ? "ready" : "idle", text: tr("foot_steps", { count: tasks.length }) }
          : { tone: "ready", text: isNew ? tr("foot_review_new", { count: tasks.length }) : tr("editor_description") };

  return (
    <KitDialog archetype="wizard" open onClose={onClose} labelledBy="tpl-editor-title" busy={saving}>
      <DialogFrame as="div" titleId="tpl-editor-title" icon={ListChecks} hue={3} title={template ? tr("editor_edit") : tr("editor_new")} subtitle={tr("editor_subtitle")}
        onClose={onClose} closeLabel={tr("close")} closeDisabled={saving} status={status}
        progress={<WizardRail steps={rail} label={tr("wizard_aria")} onStep={(id) => setStep(id as Step)}
          stepLabel={(position, item) => tr("wizard_step_of", { n: position + 1, total: WIZARD.length, label: item.label })} />}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{tr("cancel")}</DialogButton>
            {index > 0 && <DialogButton icon={ArrowLeft} disabled={saving} onClick={() => setStep(WIZARD[index - 1] ?? "details")}>{tr("back")}</DialogButton>}
            {step !== "review"
              ? <DialogButton variant="primary" onClick={next}>{tr("next")}<ArrowRight size={16} aria-hidden="true" /></DialogButton>
              : <DialogButton variant="primary" intent="success" icon={Check} busy={saving} onClick={() => void save()}>{tr("save")}</DialogButton>}
          </>
        )}>
        <DialogBody asideLabel={tr("preview_label")} asideWidth="lg"
          aside={<ChecklistPreview tr={tr} code={code} name={name} tasks={tasks} ownerName={ownerName} />}>
          {failure && <InlineError message={failure} />}
          {step === "details" && <DetailsStep tr={tr} isNew={isNew} code={code} name={name} error={error} onCode={setCode} onName={setName} />}
          {step === "steps" && (
            <StepsStep tr={tr} tasks={tasks} owners={ownerOptions} ownersLoading={owners.isLoading} ownersFailed={Boolean(owners.error)} ownerLabel={ownerLabel}
              error={error("tasks")} onUpdate={update} onMove={move} onRemove={(position) => setTasks((list) => list.filter((_, at) => at !== position))}
              onAdd={() => setTasks((list) => [...list, { key: "", title: "", required: true, owner: "" }])} />
          )}
          {step === "review" && <ReviewStep tr={tr} code={code} name={name} tasks={tasks} ownerName={ownerName} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
