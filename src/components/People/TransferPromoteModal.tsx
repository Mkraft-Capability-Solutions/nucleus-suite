"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowRightLeft, CheckCircle2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { FilledField } from "@/components/Common/FilledField";
import {
  ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, GridFull, InlineError, KitDialog, OptionalMark, PersonChip,
  type CheckItem, type Choice, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import {
  createMovementSchema, EMPLOYMENT_MOVEMENT_LABELS, EMPLOYMENT_MOVEMENT_TYPES, movementIssues,
  type CreateMovementInput, type EmploymentMovementType, type MovementEmployee,
} from "@/lib/employment-movements";
import { announcePeopleChange, fetchCompanies, postMovement, type CompanyOption } from "./movement-api";
import { MOVEMENT_HINTS, MOVEMENT_LOOK, MovementSummary, type Change } from "./TransferPromoteParts";

export type TransferPromoteEmployee = MovementEmployee;

type Props = { open: boolean; employee: TransferPromoteEmployee; today: string; hasHire: boolean; onClose: () => void; onSaved?: (status: "applied" | "scheduled") => void };
type Draft = { movementType: EmploymentMovementType; toCompanyId: string; toDesignation: string; toDepartment: string; toCurrency: string; effectiveDate: string; remarks: string };

const TITLE_ID = "transfer-promote-title";
/** createMovementSchema: remarks max(1000). */
const REMARKS_MAX = 1000;
const FIELD_ORDER = ["movementType", "toCompanyId", "toDesignation", "toDepartment", "toCurrency", "effectiveDate", "remarks"] as const;
const FIELD_ID: Record<(typeof FIELD_ORDER)[number], string> = {
  movementType: "mv-type", toCompanyId: "mv-company", toDesignation: "mv-designation", toDepartment: "mv-department", toCurrency: "mv-currency", effectiveDate: "mv-date", remarks: "mv-remarks",
};

/**
 * Records an intra-group movement (POST /api/v1/employees/:id/movements) as a kit "form": the movement as cards,
 * where to and when, beside a live summary of current → new and the rules the server applies (movementIssues).
 * Companies come from the group structure API.
 */
export default function TransferPromoteModal({ open, employee, today, hasHire, onClose, onSaved }: Props) {
  const { t, locale } = useTranslation();
  const [companies, setCompanies] = useState<{ state: "loading" } | { state: "error"; message: string } | { state: "ready"; items: CompanyOption[] }>({ state: "loading" });
  const initial = useMemo<Draft>(() => ({
    movementType: "PROMOTION", toCompanyId: employee.companyId ?? "", toDesignation: employee.designation ?? "", toDepartment: employee.department ?? "",
    toCurrency: employee.currency ?? "", effectiveDate: today, remarks: "",
  }), [employee, today]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(initial); setErrors({}); setFormError(null); keyRef.current = null;
    let active = true;
    setCompanies({ state: "loading" });
    void fetchCompanies().then((result) => {
      if (!active) return;
      if (result.ok && result.data) setCompanies({ state: "ready", items: result.data.filter((company) => company.status === "active") });
      else setCompanies({ state: "error", message: result.message || t("people.movements.companiesError", "The group's companies could not be loaded.") });
    });
    return () => { active = false; };
  }, [open, initial, t]);

  const update = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    keyRef.current = null;
    setDraft((current) => {
      const next = { ...current, [key]: value };
      if (key === "toCompanyId" && companies.state === "ready") {
        const company = companies.items.find((item) => item.id === value);
        if (company && value !== employee.companyId) next.toCurrency = company.currencyCode;
      }
      return next;
    });
    setErrors((current) => ({ ...current, [key]: "" }));
  };

  const toInput = (): CreateMovementInput => ({
    movementType: draft.movementType, toCompanyId: draft.toCompanyId,
    toDesignation: draft.toDesignation.trim() || null, toDepartment: draft.toDepartment.trim() || null,
    toCurrency: draft.toCurrency.trim().toUpperCase() || null, effectiveDate: draft.effectiveDate, remarks: draft.remarks.trim() || null,
  });
  const current = { companyId: employee.companyId, designation: employee.designation, department: employee.department, currency: employee.currency };
  /** The same checks submit runs, computed live for the summary (the server applies them again). */
  const check = (): Record<string, string> => {
    const parsed = createMovementSchema.safeParse(toInput());
    const found: Record<string, string> = {};
    if (!parsed.success) for (const issue of parsed.error.issues) found[issue.path.join(".")] ??= issue.message;
    else for (const issue of movementIssues(parsed.data, current, { hasHire, today, joiningDate: employee.joiningDate })) found[issue.field] ??= issue.issue;
    return found;
  };
  const live = check();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const parsed = createMovementSchema.safeParse(toInput());
    const fieldErrors = check();
    if (!parsed.success || Object.keys(fieldErrors).length) {
      setErrors(fieldErrors);
      const first = FIELD_ORDER.find((field) => fieldErrors[field]);
      if (first) window.requestAnimationFrame(() => document.getElementById(FIELD_ID[first])?.focus());
      return;
    }
    keyRef.current ??= crypto.randomUUID();
    setPending(true);
    const result = await postMovement(employee.id, parsed.data, keyRef.current);
    setPending(false);
    if (!result.ok) {
      const mapped: Record<string, string> = {};
      for (const detail of result.details) mapped[detail.field] = detail.issue;
      setErrors(mapped);
      setFormError(result.message || t("people.movements.saveError", "The movement could not be saved. Check your connection and try again."));
      return;
    }
    announcePeopleChange({ employeeId: employee.id, kind: "movement" });
    onSaved?.(result.data?.status ?? "applied");
    onClose();
  }

  const companyName = (id: string | null) => (companies.state === "ready" ? companies.items.find((item) => item.id === id)?.name : null) ?? t("people.movements.noCompany", "No company recorded");
  const typeLabel = (type: EmploymentMovementType) => t(`people.movements.types.${type}`, EMPLOYMENT_MOVEMENT_LABELS[type]);
  const typeOptions: Array<Choice<EmploymentMovementType>> = EMPLOYMENT_MOVEMENT_TYPES.filter((type) => type !== "HIRE" || !hasHire).map((type) => ({
    value: type, label: typeLabel(type), icon: MOVEMENT_LOOK[type].icon, hue: MOVEMENT_LOOK[type].hue,
    description: t(`people.movements.typeHint.${type}`, MOVEMENT_HINTS[type]),
  }));
  const scheduled = draft.effectiveDate > today;
  const dateText = /^\d{4}-\d{2}-\d{2}$/.test(draft.effectiveDate)
    ? new Intl.DateTimeFormat(locale || undefined, { day: "numeric", month: "long", year: "numeric" }).format(new Date(`${draft.effectiveDate}T00:00:00`))
    : t("people.movements.noDate", "No date chosen");
  const changes: Change[] = [
    { id: "company", label: t("people.movements.toCompany", "To company"), from: employee.companyId ? companyName(employee.companyId) : null, to: draft.toCompanyId ? companyName(draft.toCompanyId) : null },
    { id: "designation", label: t("people.movements.toDesignation", "Designation"), from: employee.designation, to: draft.toDesignation.trim() || null },
    { id: "department", label: t("people.movements.toDepartment", "Department"), from: employee.department, to: draft.toDepartment.trim() || null },
    { id: "currency", label: t("people.movements.toCurrency", "Payroll currency"), from: employee.currency, to: draft.toCurrency.trim().toUpperCase() || null },
  ];
  const checks: CheckItem[] = Object.entries(live).filter(([, message]) => message).map(([field, message]) => ({ id: field, severity: "block", text: message }));
  if (companies.state === "error") checks.unshift({ id: "companies", severity: "block", text: companies.message });
  if (scheduled) checks.push({ id: "scheduled", severity: "info", text: t("people.movements.scheduledHint", "A future date is applied to the employee record automatically on that day.") });
  const blocking = checks.filter((item) => item.severity === "block").length;
  const status: FootStatusValue = formError ? { tone: "failed", text: formError }
    : pending ? { tone: "loading", text: t("people.movements.saving", "Saving…") }
    : companies.state === "loading" ? { tone: "loading", text: t("people.movements.loadingCompanies", "Loading companies…") }
    : blocking > 0 ? { tone: "block", text: t("people.movements.footBlocked", "{count, plural, one {# check needs} other {# checks need}} attention before this can be recorded.", { count: blocking }) }
    : { tone: "ready", text: scheduled
      ? t("people.movements.footScheduled", "{type} for {name} will be applied automatically on {date}.", { type: typeLabel(draft.movementType), name: employee.name, date: dateText })
      : t("people.movements.footApplied", "{type} for {name} will be applied to the employee record today.", { type: typeLabel(draft.movementType), name: employee.name }) };
  const optional = <OptionalMark>{t("people.movements.optional", "(optional)")}</OptionalMark>;
  const shown = (field: string) => errors[field] || undefined;

  return (
    <KitDialog archetype="form" open={open} onClose={onClose} labelledBy={TITLE_ID} busy={pending}>
      <DialogFrame
        titleId={TITLE_ID} icon={ArrowRightLeft} hue={5}
        title={t("people.movements.title", "Transfer or promote")}
        subtitle={t("people.movements.subtitle", "Each movement is kept in the employment history with an audit record.")}
        headerExtra={<PersonChip label={t("people.movements.employee", "Employee")} name={employee.name} meta={[employee.designation, companyName(employee.companyId)]} locale={locale} />}
        onClose={onClose} closeLabel={t("people.movements.close", "Close")} closeDisabled={pending}
        onSubmit={(event) => void submit(event)}
        status={status}
        actions={<>
          <DialogButton onClick={onClose} disabled={pending}>{t("common.cancel", "Cancel")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent="success" icon={CheckCircle2} busy={pending} disabled={companies.state !== "ready"}>{t("people.movements.save", "Record movement")}</DialogButton>
        </>}
      >
        <DialogBody asideLabel={t("people.movements.summary", "Movement summary")} aside={
          <MovementSummary
            eyebrow={t("people.movements.summaryEyebrow", "This movement")} typeLabel={typeLabel(draft.movementType)}
            whenText={t("people.movements.effectiveOn", "Effective {date}", { date: dateText })}
            scheduled={scheduled} scheduledLabel={t("people.movements.scheduled", "Scheduled")} appliedLabel={t("people.movements.appliedToday", "Applies today")}
            changesHeading={t("people.movements.changesHeading", "Current → new")} changes={changes}
            none={t("people.movements.notRecorded", "Not recorded")} unchanged={t("people.movements.unchanged", "Unchanged")}
            checksHeading={t("people.movements.checksHeading", "Checks")} checks={checks}
            okText={t("people.movements.checksOk", "The movement meets every rule.")}
          />
        }>
          {formError ? <InlineError message={formError} /> : null}
          <DialogSection id="mv-sec-type" step={1} done={!live.movementType} title={t("people.movements.type", "Movement")}>
            <ChoiceCards name="mv-type" firstId={FIELD_ID.movementType} labelledBy="mv-sec-type" options={typeOptions} value={draft.movementType} invalid={Boolean(shown("movementType"))}
              onChange={(value) => update("movementType", value)} />
            {shown("movementType") ? <InlineError message={shown("movementType")} /> : null}
          </DialogSection>
          <DialogSection id="mv-sec-where" step={2} done={!live.toCompanyId && !live.toDesignation && !live.toDepartment && !live.toCurrency} title={t("people.movements.whereHeading", "New position")}>
            <DialogGrid columns={2}>
              <FilledField as="select" id={FIELD_ID.toCompanyId} required label={t("people.movements.toCompany", "To company")} error={shown("toCompanyId")} value={draft.toCompanyId} disabled={companies.state !== "ready"} aria-busy={companies.state === "loading"} onChange={(event) => update("toCompanyId", event.target.value)}>
                <option value="">{companies.state === "loading" ? t("people.movements.loadingCompanies", "Loading companies…") : t("people.movements.chooseCompany", "Choose a company")}</option>
                {companies.state === "ready" && companies.items.map((company) => (
                  <option key={company.id} value={company.id}>{company.name}{company.industry ? ` · ${company.industry}` : ""}</option>
                ))}
              </FilledField>
              <FilledField id={FIELD_ID.toCurrency} label={t("people.movements.toCurrency", "Payroll currency")} error={shown("toCurrency")} value={draft.toCurrency} maxLength={3} onChange={(event) => update("toCurrency", event.target.value.toUpperCase())} />
              <FilledField id={FIELD_ID.toDesignation} label={t("people.movements.toDesignation", "Designation")} error={shown("toDesignation")} value={draft.toDesignation} maxLength={120}
                hint={employee.designation ? t("people.movements.currently", "Currently: {value}", { value: employee.designation }) : undefined} onChange={(event) => update("toDesignation", event.target.value)} />
              <FilledField id={FIELD_ID.toDepartment} label={t("people.movements.toDepartment", "Department")} error={shown("toDepartment")} value={draft.toDepartment} maxLength={80}
                hint={employee.department ? t("people.movements.currently", "Currently: {value}", { value: employee.department }) : undefined} onChange={(event) => update("toDepartment", event.target.value)} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="mv-sec-when" step={3} done={!live.effectiveDate && Boolean(draft.effectiveDate)} title={t("people.movements.whenHeading", "When and why")} grow>
            <DialogGrid columns={2}>
              <FilledField id={FIELD_ID.effectiveDate} type="date" required label={t("people.movements.effectiveDate", "Effective date")} error={shown("effectiveDate")} value={draft.effectiveDate} min={employee.joiningDate ?? undefined}
                hint={scheduled ? t("people.movements.scheduledHint", "A future date is applied to the employee record automatically on that day.") : undefined} onChange={(event) => update("effectiveDate", event.target.value)} />
              <GridFull>
                <FilledField as="textarea" id={FIELD_ID.remarks} label={<>{t("people.movements.remarksLabel", "Remarks")} {optional}</>} error={shown("remarks")} value={draft.remarks} maxLength={REMARKS_MAX} rows={3}
                  hint={t("people.movements.remarksCount", "{count}/{max}", { count: draft.remarks.length, max: REMARKS_MAX })} onChange={(event) => update("remarks", event.target.value)} />
              </GridFull>
            </DialogGrid>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
