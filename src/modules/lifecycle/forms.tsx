"use client";

import { useState, type FormEvent } from "react";
import { Circle, ListChecks, UserPlus } from "lucide-react";
import {
  Callout, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, InlineError, KitDialog, PersonChip, SummaryHeadline, Timeline,
  type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { FilledField } from "@/components/Common/FilledField";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useLc, useNotify, useOwnerLabel } from "./shared";
import { startOnboarding, type Template } from "./data";
import { DEFAULT_TEMPLATE_CODE } from "./format";

export { StartExitForm } from "./ExitForm";

export type PersonOption = { id: string; label: string; name?: string; code?: string; joiningDate?: string | null };

/**
 * Start onboarding (POST /api/v1/onboarding/instances): pick the joiner and the checklist as cards; the summary shows
 * who it is for and every step the joiner will go through, from the chosen template.
 */
export function StartOnboardingForm({ people, templates, onClose, onSaved }: { people: PersonOption[]; templates: Template[]; onClose: () => void; onSaved: () => void }) {
  const { tr, date, locale } = useLc("forms");
  const ownerLabel = useOwnerLabel();
  const notify = useNotify();
  const active = templates.filter((template) => template.attributes.status !== "archived" && template.attributes.code);
  const [employeeId, setEmployeeId] = useState("");
  const [templateCode, setTemplateCode] = useState(active[0]?.attributes.code ?? DEFAULT_TEMPLATE_CODE);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const chosen = active.find((template) => template.attributes.code === templateCode);
  const steps = chosen?.attributes.tasks ?? [];
  const person = people.find((entry) => entry.id === employeeId) ?? null;
  const checklistName = chosen?.attributes.name ?? chosen?.attributes.code ?? tr("default_template");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!employeeId) {
      setError(tr("err_joiner"));
      document.getElementById("ob-employee")?.focus();
      return;
    }
    setError(null);
    setSaving(true);
    setFailure(null);
    try {
      await startOnboarding(employeeId, templateCode);
      notify.success(tr("toast_onboarding"), person?.label ?? "");
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const options = active.length
    ? active.map((template) => ({ value: template.attributes.code ?? "", label: template.attributes.name ?? template.attributes.code ?? "", icon: ListChecks, meta: tr("steps_count", { count: template.attributes.tasks?.length ?? 0 }) }))
    : [{ value: DEFAULT_TEMPLATE_CODE, label: tr("default_template"), icon: ListChecks, description: tr("default_steps_note") }];
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : !person ? { tone: error ? "block" : "idle", text: error ?? tr("foot_pick_joiner") }
      : { tone: "ready", text: tr("foot_onboarding_ready", { name: person.name ?? person.label, checklist: checklistName, count: steps.length }) };

  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy="start-onboarding-title" busy={saving}>
      <DialogFrame titleId="start-onboarding-title" icon={UserPlus} tone="ok" title={tr("onboarding_title")} subtitle={tr("onboarding_description")}
        onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tr("close")} closeDisabled={saving} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{tr("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={UserPlus} busy={saving}>{tr("start")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={tr("onboarding_summary")}
          aside={(
            <>
              <SummaryHeadline eyebrow={tr("summary_eyebrow")} value={chosen ? String(steps.length) : checklistName} unit={chosen ? tr("steps_unit", { count: steps.length }) : undefined} caption={chosen ? checklistName : undefined} />
              <PersonChip label={tr("joiner")} name={person ? person.name ?? person.label : null} missingText={tr("joiner_none")} locale={locale} tone="ok"
                meta={person ? [person.code, person.joiningDate ? tr("joined_on", { date: date(person.joiningDate) }) : null] : undefined} />
              {chosen ? (steps.length ? (
                <Timeline label={tr("checklist")} items={steps.map((task, index) => ({
                  id: `${task.key ?? task.code ?? index}`, state: "pending", icon: Circle, title: task.title ?? "",
                  meta: task.required === false ? `${ownerLabel(task.owner)} · ${tr("optional")}` : ownerLabel(task.owner),
                }))} />
              ) : <EmptyState icon={ListChecks} title={tr("no_steps")} />) : <Callout tone="info">{tr("default_steps_note")}</Callout>}
            </>
          )}>
          {failure && <InlineError message={failure} />}
          <DialogSection id="ob-joiner-heading" step={1} done={Boolean(person)} title={tr("joiner_heading")} description={tr("joiner_hint")}>
            <FilledField as="select" id="ob-employee" required label={tr("joiner")} value={employeeId} error={error ?? undefined}
              hint={people.length === 0 ? tr("people_empty") : undefined}
              onChange={(event) => { setEmployeeId(event.target.value); setError(null); setFailure(null); }}>
              <option value="">{tr("choose_employee")}</option>
              {people.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </FilledField>
          </DialogSection>
          <DialogSection id="ob-template-heading" step={2} done={Boolean(templateCode)} title={tr("checklist_heading")} description={tr("checklist_hint")} grow>
            <ChoiceCards name="ob-template" labelledBy="ob-template-heading" firstId="ob-template" value={templateCode} onChange={setTemplateCode} size="md"
              options={options} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
