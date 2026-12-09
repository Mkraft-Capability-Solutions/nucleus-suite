"use client";

import { Settings2, Trash2 } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { DialogButton, DialogSection, OptionalMark } from "@/components/ui/dialog-kit";
import styles from "./WorkflowBuilderModal.module.css";
import { useT } from "./engagement-client";
import { STEP_ICONS, WF_NS, stepTypeLabel, type Catalogue, type Step, type StepType } from "./workflow-model";

const NS = WF_NS;
const SLA_MIN = 1;
const SLA_MAX = 720;
const DEFAULT_APPROVAL_SLA = 24;

/** Edits one step of the draft (the studio's side column). Changes stay local until the workflow is saved (PUT with If-Match). */
export default function WorkflowStepInspector({ step, index, catalogue, canEdit, onChange, onDelete }: {
  step: Step;
  index: number;
  catalogue: Catalogue;
  canEdit: boolean;
  onChange: (next: Step) => void;
  onDelete: () => void;
}) {
  const { t } = useT();
  const titleError = step.title.trim().length < 2 ? t(`${NS}.err_step_title`, "Each step needs a title of at least 2 characters.") : "";
  const slaError = step.type === "approval" && !step.slaHours ? t(`${NS}.issue_approval_without_sla`, "Approval steps need an SLA in hours.") : "";
  const Icon = STEP_ICONS[step.type];

  return (
    <DialogSection
      id="wf-inspector-head"
      icon={Settings2}
      hue={5}
      title={t(`${NS}.text_step_n`, "Step {n}", { n: index + 1 })}
      description={<span className={styles.inspectorType}><Icon size={14} aria-hidden="true" />{stepTypeLabel(step.type, t)}</span>}
      action={canEdit && index > 0 ? (
        <DialogButton variant="ghost" icon={Trash2} onClick={onDelete} aria-label={t(`${NS}.text_delete_step`, "Delete step")}>{t(`${NS}.text_delete_short`, "Delete")}</DialogButton>
      ) : undefined}
    >
      <div className={styles.inspectorBody}>
        <FilledField as="select" id="wf-step-type" required label={t(`${NS}.text_type`, "Step type")} value={step.type} disabled={!canEdit || index === 0}
          onChange={(event) => {
            const type = event.target.value as StepType;
            onChange({ ...step, type, operator: type === "condition" ? step.operator ?? catalogue.operators[0] ?? null : null, slaHours: type === "approval" ? step.slaHours ?? DEFAULT_APPROVAL_SLA : step.slaHours });
          }}>
          {catalogue.stepTypes.filter((type) => index === 0 || type !== "trigger").map((type) => <option key={type} value={type}>{stepTypeLabel(type, t)}</option>)}
        </FilledField>
        <FilledField id="wf-step-title" required label={t(`${NS}.text_title`, "Title")} value={step.title} maxLength={120} disabled={!canEdit} error={titleError}
          onChange={(event) => onChange({ ...step, title: event.target.value })} />
        <FilledField as="textarea" id="wf-step-desc" rows={3} label={<>{t(`${NS}.text_description`, "Description")} <OptionalMark>{t(`${NS}.text_optional`, "(optional)")}</OptionalMark></>} value={step.description} maxLength={300} disabled={!canEdit}
          onChange={(event) => onChange({ ...step, description: event.target.value })} />
        {step.type === "condition" && (
          <FilledField as="select" id="wf-step-op" required label={t(`${NS}.text_operator`, "Operator")} value={step.operator ?? ""} disabled={!canEdit} onChange={(event) => onChange({ ...step, operator: event.target.value || null })}>
            {catalogue.operators.map((op) => <option key={op} value={op}>{t(`${NS}.operator_${op}`, op)}</option>)}
          </FilledField>
        )}
        {(step.type === "approval" || step.type === "action" || step.type === "integration") && (catalogue.approvers ?? []).length > 0 && (
          <FilledField as="select" id="wf-step-approver" label={t("workflow.studio.approver", "Assigned to")} value={step.approver ?? ""} disabled={!canEdit}
            onChange={(event) => onChange({ ...step, approver: event.target.value || null })}>
            <option value="">{t("workflow.studio.approverDefault", "Process default")}</option>
            {(catalogue.approvers ?? []).map((option) => <option key={option} value={option}>{t(`workflow.approvers.${option.replace(":", "_")}`, option)}</option>)}
          </FilledField>
        )}
        <FilledField id="wf-step-sla" type="number" min={SLA_MIN} max={SLA_MAX} step={1} required={step.type === "approval"}
          label={step.type === "approval" ? t(`${NS}.text_sla_hours`, "SLA (hours)") : t(`${NS}.text_sla_hours_optional`, "SLA in hours (optional)")}
          value={step.slaHours ?? ""} disabled={!canEdit} error={slaError}
          onChange={(event) => onChange({ ...step, slaHours: event.target.value ? Math.max(SLA_MIN, Math.min(SLA_MAX, Math.trunc(Number(event.target.value)))) : null })} />
      </div>
    </DialogSection>
  );
}
