"use client";

import { ListOrdered, Plus, Terminal } from "lucide-react";
import { Callout, CheckList, DialogButton, DialogSection, Timeline } from "@/components/ui/dialog-kit";
import styles from "./WorkflowBuilderModal.module.css";
import type { Translate } from "./engagement-client";
import { STEP_ICONS, WF_NS as NS, issueLabel, stepTypeLabel, type Step, type Trace } from "./workflow-model";

/** The step canvas and the simulation trace of the workflow studio (WorkflowBuilderModal). */

export function StepCanvas({ steps, selected, onSelect, onAppend, canAppend, maxSteps, t }: {
  steps: Step[];
  selected: number;
  onSelect: (index: number) => void;
  onAppend: () => void;
  canAppend: boolean;
  maxSteps: number;
  t: Translate;
}) {
  return (
    <DialogSection
      id="wf-canvas-head"
      icon={ListOrdered}
      hue={5}
      title={t(`${NS}.text_steps_heading`, "Steps")}
      description={t(`${NS}.text_steps_hint`, "{count, plural, one {# step} other {# steps}} of at most {max}. Select a step to edit it on the side.", { count: steps.length, max: maxSteps })}
      action={<DialogButton variant="ghost" icon={Plus} onClick={onAppend} disabled={!canAppend}>{t(`${NS}.text_add_step`, "Add step")}</DialogButton>}
    >
      <ol className={styles.canvas}>
        {steps.map((item, index) => {
          const Icon = STEP_ICONS[item.type];
          return (
            <li key={item.id ?? `new-${index}`} className={styles.node}>
              <button type="button" className={styles.nodeCard} data-selected={index === selected} data-type={item.type} aria-pressed={index === selected} onClick={() => onSelect(index)}>
                <span className={styles.nodeNum} aria-hidden="true">{index + 1}</span>
                <span className={styles.nodeIcon} aria-hidden="true"><Icon size={16} /></span>
                <span className={styles.nodeTitle}>{item.title || t(`${NS}.text_untitled`, "Untitled step")}</span>
                <span className={styles.badge}>{stepTypeLabel(item.type, t)}</span>
                {item.slaHours ? <span className={styles.badge} data-tone="sla">{t(`${NS}.text_sla_badge`, "{hours} h SLA", { hours: item.slaHours })}</span> : null}
              </button>
            </li>
          );
        })}
      </ol>
    </DialogSection>
  );
}

export function TraceResult({ trace, t }: { trace: Trace; t: Translate }) {
  return (
    <DialogSection id="wf-trace-head" icon={Terminal} tone={trace.runnable ? "ok" : "warn"} title={t(`${NS}.text_trace`, "Simulation trace")}
      description={t(`${NS}.text_trace_version`, "Dry run of version {version}.", { version: trace.version })}>
      <div aria-live="polite" className={styles.trace}>
        <Timeline
          label={t(`${NS}.text_trace`, "Simulation trace")}
          items={trace.path.map((line) => ({
            id: line.key,
            state: "done" as const,
            title: t(`${NS}.text_trace_line`, "{type}: {title}", { type: stepTypeLabel(line.type, t), title: line.title }),
            meta: line.slaHours ? t(`${NS}.text_sla_badge`, "{hours} h SLA", { hours: line.slaHours }) : undefined,
          }))}
        />
        {trace.issues.length > 0 ? (
          <CheckList label={t(`${NS}.text_trace_issues`, "Issues")} items={trace.issues.map((issue, index) => ({ id: `${issue.code}-${index}`, severity: "block", text: issueLabel(issue.code, t) }))} />
        ) : null}
        <Callout tone={trace.runnable ? "ok" : "warn"}>
          {trace.runnable ? t(`${NS}.text_runnable`, "The workflow can be activated.") : t(`${NS}.text_not_runnable`, "Fix the issues above before activating.")}
        </Callout>
      </div>
    </DialogSection>
  );
}
