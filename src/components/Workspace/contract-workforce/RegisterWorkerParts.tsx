"use client";

import { BadgeCheck, HardHat, ShieldCheck, Wrench } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  Callout, CheckList, ChoiceCards, DialogGrid, DialogSection, FactList, GridFull, Hint, OptionalMark, SummaryHeadline,
  type CheckItem, type Choice,
} from "@/components/ui/dialog-kit";
import { NS, WORKER_CATEGORIES, formatNumber, type ContractOption, type LocationOption, type Translate, type WorkerCategory } from "./api";
import { categoryLabel, categoryRule } from "./labels";
import type { WorkerForm } from "./validation";

/** Sections and live summary of the register-worker form (RegisterWorkerDialog owns state and submit). */

export type WorkerErrors = Partial<Record<keyof WorkerForm, string>>;
type Setter = <K extends keyof WorkerForm>(name: K, value: WorkerForm[K]) => void;
type FieldProps = { form: WorkerForm; errors: WorkerErrors; set: Setter; t: Translate };

const CATEGORY_ICON = { contract: HardHat, "third-party-employee": BadgeCheck, "third-party-helper": Wrench } as const;
const CATEGORY_HUE = { contract: 3, "third-party-employee": 5, "third-party-helper": 2 } as const;

export const STATUTORY_FIELDS = ["uan", "esicNumber", "aadhaar"] as const;

/** A contract option as words: the contract code, its status and its span — never a raw id. */
export function contractText(t: Translate, c: ContractOption, locale: string | undefined): string {
  const day = (iso: string) => new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium" }).format(new Date(`${iso}T00:00:00`));
  const span = c.startsOn && c.endsOn ? t(`${NS}.text_contract_span`, "{from} – {to}", { from: day(c.startsOn), to: day(c.endsOn) }) : null;
  return [c.code ?? t(`${NS}.text_contract_uncoded`, "Contract"), c.status, span].filter(Boolean).join(" · ");
}

export function WorkerSections({ form, errors, set, t, agencies, contracts, locations, locale }: FieldProps & {
  agencies: Array<{ id: string; name: string }>; contracts: ContractOption[]; locations: LocationOption[]; locale: string | undefined;
}) {
  const common = (name: keyof WorkerForm) => ({ id: `cw-${name}`, name, error: errors[name] });
  const optional = (text: string) => <>{text} <OptionalMark>{t(`${NS}.text_optional`, "(optional)")}</OptionalMark></>;
  const categories: ReadonlyArray<Choice<WorkerCategory>> = WORKER_CATEGORIES.map((value) => ({
    value, label: categoryLabel(t, value), description: categoryRule(t, value), icon: CATEGORY_ICON[value], hue: CATEGORY_HUE[value],
  }));
  const filled = (...names: Array<keyof WorkerForm>) => names.every((name) => String(form[name]).trim() !== "" && !errors[name]);
  return (
    <>
      <DialogSection id="cw-reg-worker" step={1} done={filled("personName", "role")} title={t(`${NS}.text_section_worker`, "Worker")}>
        <DialogGrid columns={2}>
          <FilledField {...common("personName")} required label={t(`${NS}.text_worker_full_name_label`, "Worker full name")}
            type="text" maxLength={120} autoComplete="off" value={form.personName} onChange={(e) => set("personName", e.target.value)} />
          <FilledField {...common("role")} required label={t(`${NS}.text_role_trade_label`, "Role / trade")} type="text" maxLength={80} value={form.role} onChange={(e) => set("role", e.target.value)}
            hint={t(`${NS}.placeholder_eg_loom_maintenance_specialist`, "e.g. Loom Maintenance Specialist")} />
        </DialogGrid>
      </DialogSection>
      <DialogSection id="cw-reg-agency" step={2} done={filled("agencyId", "contractId")} title={t(`${NS}.text_section_agency`, "Agency and contract")}>
        <DialogGrid columns={2}>
          <FilledField as="select" {...common("agencyId")} required label={t(`${NS}.text_contractor_agency_label`, "Contractor / agency")} value={form.agencyId} onChange={(e) => set("agencyId", e.target.value)}>
            <option value="">{t(`${NS}.text_choose`, "Choose…")}</option>
            {agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </FilledField>
          <FilledField as="select" {...common("contractId")} required label={t(`${NS}.text_contract_label`, "Contract")} value={form.contractId} onChange={(e) => set("contractId", e.target.value)} disabled={!form.agencyId}>
            <option value="">{form.agencyId ? t(`${NS}.text_choose`, "Choose…") : t(`${NS}.text_choose_agency_first`, "Choose the agency first")}</option>
            {contracts.map((c) => <option key={c.id} value={c.id}>{contractText(t, c, locale)}</option>)}
          </FilledField>
        </DialogGrid>
      </DialogSection>
      <DialogSection id="cw-reg-category" step={3} done title={t(`${NS}.text_worker_category_label`, "Worker category & rest day rules")}>
        <ChoiceCards name="category" options={categories} value={form.category} labelledBy="cw-reg-category" firstId="cw-category" onChange={(value) => set("category", value)} invalid={Boolean(errors.category)} />
      </DialogSection>
      <DialogSection id="cw-reg-site" step={4} done={filled("locationId", "startsOn", "dailyWage")} title={t(`${NS}.text_section_site`, "Site, start and wage")}>
        <DialogGrid columns={3}>
          <FilledField as="select" {...common("locationId")} required label={t(`${NS}.text_work_site_label`, "Work site / plant location")} value={form.locationId} onChange={(e) => set("locationId", e.target.value)}>
            <option value="">{t(`${NS}.text_choose`, "Choose…")}</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </FilledField>
          <FilledField {...common("startsOn")} required label={t(`${NS}.text_assignment_start_label`, "Assignment start date")} type="date" value={form.startsOn} onChange={(e) => set("startsOn", e.target.value)} />
          <FilledField {...common("dailyWage")} required label={t(`${NS}.text_daily_wage_label`, "Daily wage rate")} type="number" min="0.01" step="0.01" inputMode="decimal" value={form.dailyWage} onChange={(e) => set("dailyWage", e.target.value)} />
        </DialogGrid>
      </DialogSection>
      <DialogSection id="cw-reg-ids" step={5} done={STATUTORY_FIELDS.every((name) => !errors[name]) && STATUTORY_FIELDS.some((name) => form[name].trim() !== "")} title={t(`${NS}.text_section_ids`, "Statutory IDs")}>
        <DialogGrid columns={3}>
          <FilledField {...common("uan")} label={optional(t(`${NS}.text_uan_12_digits`, "UAN (12 digits)"))} type="text" inputMode="numeric" maxLength={12} value={form.uan} onChange={(e) => set("uan", e.target.value)} />
          <FilledField {...common("esicNumber")} label={optional(t(`${NS}.text_esic_number_label`, "ESIC number (10 to 17 digits)"))} type="text" inputMode="numeric" maxLength={17} value={form.esicNumber} onChange={(e) => set("esicNumber", e.target.value)} />
          <FilledField {...common("aadhaar")} label={optional(t(`${NS}.text_aadhaar_12_digits`, "Aadhaar (12 digits)"))} type="text" inputMode="numeric" maxLength={12} autoComplete="off" value={form.aadhaar} onChange={(e) => set("aadhaar", e.target.value)} />
          <GridFull><Hint>{t(`${NS}.text_aadhaar_note`, "Only the last four digits of Aadhaar are stored.")}</Hint></GridFull>
        </DialogGrid>
      </DialogSection>
    </>
  );
}

export function WorkerSummary({ form, t, locale, agencyName, contract, location, missing }: {
  form: WorkerForm; t: Translate; locale: string | undefined; agencyName: string | null; contract: ContractOption | null; location: LocationOption | null; missing: number;
}) {
  const none = t(`${NS}.text_not_chosen`, "Not chosen yet");
  const wage = Number(form.dailyWage);
  const start = /^\d{4}-\d{2}-\d{2}$/.test(form.startsOn) ? new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium" }).format(new Date(`${form.startsOn}T00:00:00`)) : none;
  const ids = STATUTORY_FIELDS.filter((name) => form[name].trim() !== "").length;
  const checks: CheckItem[] = [
    missing === 0
      ? { id: "required", severity: "ok", text: t(`${NS}.text_check_required_done`, "Every required detail is filled in.") }
      : { id: "required", severity: "info", text: t(`${NS}.text_check_required_left`, "{count, plural, one {# required detail} other {# required details}} still to fill in.", { count: missing }) },
    { id: "ids", severity: ids === STATUTORY_FIELDS.length ? "ok" : "info", text: t(`${NS}.text_check_ids`, "{count} of {total} statutory IDs given.", { count: ids, total: STATUTORY_FIELDS.length }) },
  ];
  return (
    <>
      <SummaryHeadline eyebrow={t(`${NS}.text_daily_wage_label`, "Daily wage rate")}
        value={form.dailyWage.trim() !== "" && Number.isFinite(wage) && wage > 0 ? formatNumber(locale, wage, 2) : t(`${NS}.text_not_entered`, "Not entered")}
        caption={t(`${NS}.text_wage_caption`, "Per day worked, in the contract's currency.")} />
      <FactList label={t(`${NS}.text_summary`, "Registration summary")} items={[
        { id: "worker", label: t(`${NS}.text_section_worker`, "Worker"), value: form.personName.trim() || none, tone: form.personName.trim() ? undefined : "muted" },
        { id: "trade", label: t(`${NS}.text_role_trade_label`, "Role / trade"), value: form.role.trim() || none, tone: form.role.trim() ? undefined : "muted" },
        { id: "agency", label: t(`${NS}.text_contractor_agency_label`, "Contractor / agency"), value: agencyName ?? none, tone: agencyName ? undefined : "muted" },
        { id: "contract", label: t(`${NS}.text_contract_label`, "Contract"), value: contract ? (contract.code ?? contract.status ?? none) : none, tone: contract ? undefined : "muted" },
        { id: "site", label: t(`${NS}.text_work_site_label`, "Work site / plant location"), value: location?.name ?? none, tone: location ? undefined : "muted" },
        { id: "start", label: t(`${NS}.text_assignment_start_label`, "Assignment start date"), value: start },
      ]} />
      <Callout tone="info" icon={ShieldCheck} title={categoryLabel(t, form.category)}>{categoryRule(t, form.category)}</Callout>
      <CheckList label={t(`${NS}.text_checks`, "Checks")} items={checks} />
    </>
  );
}
