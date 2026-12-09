"use client";

import { ArrowLeftRight, Briefcase, ShieldAlert, UserPlus, Users, Wallet } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, ChoiceCards, DialogGrid, DialogSection, FactList, GridFull, Hint, NumberStepper, type Fact } from "@/components/ui/dialog-kit";
import { employeeLabel, type Employee, type Translate } from "../workspaceHttp";
import type { RequisitionRegister } from "./types";
import { MAX_POSITIONS, type RequisitionForm } from "./requisition-rules";
import { NS } from "./useRecruitmentData";

type StepProps = {
  t: Translate;
  form: RequisitionForm;
  errors: Record<string, string>;
  update: <K extends keyof RequisitionForm>(key: K, value: RequisitionForm[K]) => void;
  register: RequisitionRegister;
  people: Employee[];
};

function PersonOptions({ t, people }: { t: Translate; people: Employee[] }) {
  return (
    <>
      <option value="">{t(`${NS}.text_choose_employee`, "Choose an employee")}</option>
      {people.map((person) => <option key={person.id} value={person.id}>{employeeLabel(person)}</option>)}
    </>
  );
}

/** Step 1: what the role is and whether it adds headcount or backfills a vacated position. */
export function RoleStep({ t, form, errors, update, register, people }: StepProps) {
  const done = (field: string) => !errors[field];
  return (
    <>
      <DialogSection id="req-sec-class" step={1} done title={t(`${NS}.text_classification`, "Requisition classification")}>
        <ChoiceCards name="req-type" size="lg" labelledBy="req-sec-class" value={form.requisitionType} onChange={(value) => update("requisitionType", value)}
          options={[
            { value: "addition", icon: UserPlus, hue: 3, label: t(`${NS}.text_new_addition`, "New headcount addition (capacity slot)"), description: t(`${NS}.text_addition_desc`, "Uses the sanctioned strength of the department and designation.") },
            { value: "replacement", icon: ArrowLeftRight, hue: 5, label: t(`${NS}.text_replacement_backfill`, "Replacement backfill (vacated code)"), description: t(`${NS}.text_replacement_desc`, "Refills a position someone has left; no new headcount is used.") },
          ]} />
      </DialogSection>
      <DialogSection id="req-sec-role" step={2} done={done("title") && done("departmentId") && done("designation")} title={t(`${NS}.text_role_heading`, "The role")}>
        <DialogGrid columns={2}>
          <GridFull>
            <FilledField id="req-title" required label={t(`${NS}.text_job_title`, "Job title")} value={form.title} onChange={(e) => update("title", e.target.value)} maxLength={200} error={errors.title} />
          </GridFull>
          <FilledField as="select" id="req-departmentId" required label={t(`${NS}.text_department`, "Department")} value={form.departmentId} onChange={(e) => update("departmentId", e.target.value)} error={errors.departmentId}>
            {register.departments.length === 0 && <option value="">{t(`${NS}.text_none_available`, "None available")}</option>}
            {register.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
          </FilledField>
          <FilledField id="req-designation" required={form.requisitionType === "addition"} label={t(`${NS}.text_designation`, "Designation")} hint={form.requisitionType === "addition" ? undefined : t(`${NS}.text_optional`, "(optional)")}
            value={form.designation} onChange={(e) => update("designation", e.target.value)} maxLength={120} error={errors.designation} />
        </DialogGrid>
      </DialogSection>
      {form.requisitionType === "replacement" && (
        <DialogSection id="req-sec-vacated" step={3} done={done("againstPositionCode") && done("replacingEmployeeId")} title={t(`${NS}.text_vacated_tracking`, "Vacated position tracking")}>
          <DialogGrid columns={2}>
            <FilledField id="req-againstPositionCode" required label={t(`${NS}.text_vacated_code`, "Vacated position code")} value={form.againstPositionCode} onChange={(e) => update("againstPositionCode", e.target.value)} maxLength={40} error={errors.againstPositionCode} />
            <FilledField as="select" id="req-replacingEmployeeId" required label={t(`${NS}.text_previous_incumbent`, "Previous incumbent")} value={form.replacingEmployeeId} onChange={(e) => update("replacingEmployeeId", e.target.value)} error={errors.replacingEmployeeId}>
              <PersonOptions t={t} people={people} />
            </FilledField>
          </DialogGrid>
        </DialogSection>
      )}
    </>
  );
}

/** Step 2: how many people and the annual CTC ceiling; the quota verdict sits in the summary. */
export function HeadcountStep({ t, form, errors, update }: StepProps) {
  return (
    <>
      <DialogSection id="req-sec-positions" icon={Users} hue={3} title={t(`${NS}.text_positions`, "Positions")} description={t(`${NS}.text_positions_hint`, "Each position is checked against the sanctioned strength in the summary.")}>
        <NumberStepper id="req-positions" value={form.positions} onChange={(value) => update("positions", value)} min={1} max={MAX_POSITIONS} inputMode="numeric"
          decrementLabel={t(`${NS}.text_fewer_positions`, "One position fewer")} incrementLabel={t(`${NS}.text_more_positions`, "One position more")} invalid={Boolean(errors.positions)} describedBy={errors.positions ? "req-positions-error" : undefined} />
        {errors.positions && <Hint id="req-positions-error">{errors.positions}</Hint>}
      </DialogSection>
      <DialogSection id="req-sec-budget" icon={Wallet} hue={4} title={t(`${NS}.text_budget`, "Budget (annual CTC)")} description={t(`${NS}.text_budget_hint`, "The highest annual CTC an offer on this requisition may carry; offers above it need a CTC exception.")}>
        <FilledField id="req-ctcMaxMinor" type="number" required min={1} step={1000} inputMode="numeric" label={t(`${NS}.text_budget`, "Budget (annual CTC)")} value={form.budget} onChange={(e) => update("budget", e.target.value)} error={errors.ctcMaxMinor} />
      </DialogSection>
    </>
  );
}

/** Step 3: who owns the hire and whether an executive override of the quota is requested. */
export function ApprovalStep({ t, form, errors, update, register, people }: StepProps) {
  return (
    <>
      <DialogSection id="req-sec-manager" icon={Briefcase} hue={2} title={t(`${NS}.text_hiring_manager`, "Hiring manager")}>
        <FilledField as="select" id="req-hiringManagerEmployeeId" required label={t(`${NS}.text_hiring_manager`, "Hiring manager")} value={form.hiringManagerEmployeeId} onChange={(e) => update("hiringManagerEmployeeId", e.target.value)} error={errors.hiringManagerEmployeeId}>
          <PersonOptions t={t} people={people} />
        </FilledField>
      </DialogSection>
      <DialogSection id="req-sec-override" icon={ShieldAlert} tone="warn" grow title={t(`${NS}.text_waiver`, "Request an executive headcount expansion override")}
        description={register.overriderAuthorised ? undefined : t(`${NS}.text_waiver_hint`, "An approver holding the manpower-approval permission decides the override at approval.")}>
        <ChoiceCards name="req-override" size="sm" labelledBy="req-sec-override" value={form.overrideRequested ? "yes" : "no"} onChange={(value) => update("overrideRequested", value === "yes")}
          options={[
            { value: "no", tone: "ok", label: t(`${NS}.text_override_no`, "Stay within the sanctioned quota") },
            { value: "yes", tone: "warn", label: t(`${NS}.text_override_yes`, "Ask for an override") },
          ]} />
        {form.overrideRequested && (
          <FilledField as="textarea" id="req-overrideReason" rows={4} required label={t(`${NS}.text_waiver_reason`, "Justification")} value={form.overrideReason} onChange={(e) => update("overrideReason", e.target.value)} maxLength={1000}
            hint={t(`${NS}.text_min_chars`, "At least {min} characters.", { min: register.overrideReasonMinLength })} error={errors.overrideReason} />
        )}
      </DialogSection>
      {register.controlNote && <Callout tone="info" title={t(`${NS}.text_control_title`, "Manpower control")}>{register.controlNote}</Callout>}
    </>
  );
}

/** Step 4: everything the requisition will be saved with. */
export function ReviewStep({ t, form, register, people, locale }: StepProps & { locale: string | undefined }) {
  const person = (id: string) => people.find((p) => p.id === id);
  const missing = t(`${NS}.text_not_recorded`, "Not recorded");
  const budget = Number(form.budget);
  const items: Fact[] = [
    { id: "type", label: t(`${NS}.text_classification`, "Requisition classification"), value: form.requisitionType === "addition" ? t(`${NS}.text_new_addition`, "New headcount addition (capacity slot)") : t(`${NS}.text_replacement_backfill`, "Replacement backfill (vacated code)") },
    { id: "title", label: t(`${NS}.text_job_title`, "Job title"), value: form.title.trim() || missing },
    { id: "dept", label: t(`${NS}.text_department`, "Department"), value: register.departments.find((d) => d.id === form.departmentId)?.name ?? missing },
    { id: "desig", label: t(`${NS}.text_designation`, "Designation"), value: form.designation.trim() || missing },
    ...(form.requisitionType === "replacement" ? [
      { id: "vacated", label: t(`${NS}.text_vacated_code`, "Vacated position code"), value: form.againstPositionCode.trim() || missing },
      { id: "incumbent", label: t(`${NS}.text_previous_incumbent`, "Previous incumbent"), value: person(form.replacingEmployeeId) ? employeeLabel(person(form.replacingEmployeeId) as Employee) : missing },
    ] : []),
    { id: "positions", label: t(`${NS}.text_positions`, "Positions"), value: form.positions },
    { id: "budget", label: t(`${NS}.text_budget`, "Budget (annual CTC)"), value: Number.isFinite(budget) && budget > 0 ? new Intl.NumberFormat(locale || undefined, { maximumFractionDigits: 0 }).format(budget) : missing },
    { id: "manager", label: t(`${NS}.text_hiring_manager`, "Hiring manager"), value: person(form.hiringManagerEmployeeId) ? employeeLabel(person(form.hiringManagerEmployeeId) as Employee) : missing },
    { id: "override", label: t(`${NS}.text_override_label`, "Quota override"), value: form.overrideRequested ? t(`${NS}.text_override_yes`, "Ask for an override") : t(`${NS}.text_override_no`, "Stay within the sanctioned quota"), tone: form.overrideRequested ? "warn" : "ok" },
  ];
  return (
    <DialogSection id="req-sec-review" step={4} done title={t(`${NS}.text_review_heading`, "Check and submit")} description={t(`${NS}.text_review_hint`, "The requisition is saved as a draft and goes for approval from the register.")}>
      <FactList items={items} label={t(`${NS}.text_review_heading`, "Check and submit")} />
    </DialogSection>
  );
}
