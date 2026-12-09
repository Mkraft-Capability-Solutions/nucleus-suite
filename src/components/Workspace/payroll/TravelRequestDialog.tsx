"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plane } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, GridFull, InlineError, KitDialog, PersonChip, type FootStatusValue } from "@/components/ui/dialog-kit";
import { FilledField } from "@/components/Common/FilledField";
import { majorToMinor, minorToMajor, percentOfMinor } from "@/lib/travel-expense/money";
import { travelInputSchema } from "@/lib/travel-expense/schema";
import type { DeskContextView, TravelView } from "@/lib/travel-expense/views";
import { formatMoney, useResource, useSubmitKey } from "./payroll-client";
import { usePayrollT } from "./PayrollParts";
import { tripDays } from "./desk-summary";
import { TravelSummary } from "./DeskSummaries";
import type { PersonOption } from "./payroll-types";
import { deskSend, DESK_ENDPOINTS } from "./travel-expense-client";
import { requestTypeLabel, TE, transportLabel } from "./travel-expense-labels";
import type { Notify } from "./DeskParts";

/**
 * Raise (or edit a draft / returned) travel-on-duty request: purpose, route, dates, mode, estimated cost and
 * advance. Client rules are the shared `travelInputSchema`; the server re-checks everything, including the
 * policy's advance ceiling, and its field details are mapped back onto the form.
 */

type FieldKey = "employeeId" | "requestType" | "purpose" | "origin" | "destination" | "startDate" | "endDate" | "transport" | "accommodation" | "estimatedCost" | "advance" | "contactPhone";
const SERVER_FIELD: Record<string, FieldKey> = { estimatedCostMinor: "estimatedCost", advanceMinor: "advance" };

export default function TravelRequestDialog({ context, existing, onClose, onSaved, notify }: {
  context: DeskContextView; existing: TravelView | null; onClose: () => void; onSaved: () => void; notify: Notify;
}) {
  const { t, locale } = usePayrollT();
  const currency = existing?.currency ?? context.currency ?? "";
  const people = useResource<PersonOption[]>(context.capabilities.canFileOnBehalf && !existing ? DESK_ENDPOINTS.people : null);
  const [values, setValues] = useState<Record<FieldKey, string>>({
    employeeId: existing?.employee?.id ?? "", requestType: existing?.requestType ?? "", purpose: existing?.purpose ?? "", origin: existing?.origin ?? "",
    destination: existing?.destination ?? "", startDate: existing?.startDate ?? "", endDate: existing?.endDate ?? "", transport: existing?.transport ?? "",
    accommodation: existing?.accommodation ?? "", estimatedCost: existing && currency ? minorToMajor(existing.estimatedCostMinor, currency) : "",
    advance: existing && currency ? minorToMajor(existing.advanceMinor, currency) : "0", contactPhone: existing?.contactPhone ?? "",
  });
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submitKey = useSubmitKey();
  const firstRef = useRef<HTMLSelectElement>(null);
  const title = existing ? t(`${TE}.text_edit_travel`, "Edit travel request") : t(`${TE}.text_new_travel`, "New travel request");
  const set = (field: FieldKey) => (event: { target: { value: string } }) => setValues((current) => ({ ...current, [field]: event.target.value }));

  useEffect(() => {
    firstRef.current?.focus();
  }, []);

  const estimateMinor = currency ? majorToMinor(values.estimatedCost, currency) : null;
  const advanceMinor = currency ? majorToMinor(values.advance || "0", currency) : null;
  const ceiling = estimateMinor === null ? null : context.policy.advanceMaxPercent === null ? estimateMinor : percentOfMinor(estimateMinor, context.policy.advanceMaxPercent);

  const save = async (submit: boolean) => {
    if (pending) return;
    const body = {
      ...(values.employeeId && !existing && values.employeeId !== context.employee?.id ? { employeeId: values.employeeId } : {}),
      requestType: values.requestType, purpose: values.purpose.trim(), origin: values.origin.trim(), destination: values.destination.trim(),
      startDate: values.startDate, endDate: values.endDate, transport: values.transport,
      ...(values.accommodation.trim() ? { accommodation: values.accommodation.trim() } : {}),
      estimatedCostMinor: estimateMinor ?? -1, advanceMinor: advanceMinor ?? -1, contactPhone: values.contactPhone.trim(), submit,
    };
    const parsed = travelInputSchema.safeParse(body);
    const next: Partial<Record<FieldKey, string>> = {};
    if (!currency) setServerError(t(`${TE}.text_err_currency`, "Your legal entity has no currency configured, so amounts cannot be entered."));
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = SERVER_FIELD[String(issue.path[0])] ?? (String(issue.path[0]) as FieldKey);
        next[field] = issue.message === "END_BEFORE_START" ? t(`${TE}.text_err_end_before_start`, "The return date must be on or after the start date.")
          : issue.message === "ADVANCE_EXCEEDS_ESTIMATE" ? t(`${TE}.text_err_advance_estimate`, "The advance cannot exceed the estimated cost.")
            : t(`${TE}.text_err_field`, "Check this field.");
      }
    }
    if (ceiling !== null && advanceMinor !== null && advanceMinor > ceiling) next.advance = t(`${TE}.text_err_advance_policy`, "The policy allows an advance of at most {amount}.", { amount: formatMoney(ceiling, currency, locale) });
    setErrors(next);
    const first = Object.keys(next)[0];
    if (first || !currency) {
      if (first) document.getElementById(`travel-${first}`)?.focus();
      return;
    }
    setPending(true);
    setServerError(null);
    const path = existing ? `${DESK_ENDPOINTS.travel}/${encodeURIComponent(existing.id)}/edit` : DESK_ENDPOINTS.travel;
    const result = await deskSend<TravelView>(path, body, { key: submitKey.key(JSON.stringify(body)), version: existing?.version, fallbackError: t(`${TE}.text_save_failed`, "This could not be saved. Check the details and try again.") });
    setPending(false);
    if (!result.ok) {
      setServerError(result.message);
      const mapped: Partial<Record<FieldKey, string>> = {};
      for (const detail of result.details) {
        const key = detail.field.split(".")[0] ?? "";
        mapped[SERVER_FIELD[key] ?? (key as FieldKey)] = detail.issue;
      }
      setErrors(mapped);
      notify(title, result.message, "error");
      return;
    }
    submitKey.reset();
    notify(title, submit ? t(`${TE}.text_travel_submitted`, "Travel request submitted to your manager.") : t(`${TE}.text_draft_saved`, "Draft saved."), "success");
    onSaved();
    onClose();
  };

  const onSubmit = (event: FormEvent) => { event.preventDefault(); void save(true); };
  const personList = people.state.status === "ready" ? people.state.data.filter((person) => person.status !== "separated") : [];

  const days = tripDays(values.startDate, values.endDate);
  const traveller = values.employeeId ? personList.find((person) => person.id === values.employeeId) : null;
  const status: FootStatusValue = serverError ? { tone: "failed", text: serverError }
    : !currency ? { tone: "block", text: t(`${TE}.text_err_currency`, "Your legal entity has no currency configured, so amounts cannot be entered.") }
      : ceiling !== null && advanceMinor !== null && advanceMinor > ceiling ? { tone: "block", text: t(`${TE}.text_err_advance_policy`, "The policy allows an advance of at most {amount}.", { amount: formatMoney(ceiling, currency, locale) }) }
        : estimateMinor === null || days === null ? { tone: "idle", text: t(`${TE}.text_travel_foot_idle`, "Enter the route, dates and estimated cost to see the request summary.") }
          : { tone: "ready", text: t(`${TE}.text_travel_foot_ready`, "Submitting sends a {days, plural, one {# day} other {# days}} trip estimated at {amount} to your manager.", { days, amount: formatMoney(estimateMinor, currency, locale) }) };

  return (
    <KitDialog archetype="form" open onClose={() => { if (!pending) onClose(); }} labelledBy="travel-dialog-title" busy={pending}>
      <DialogFrame titleId="travel-dialog-title" icon={Plane} hue={3} title={title} onSubmit={onSubmit} onClose={onClose} closeDisabled={pending} closeLabel={t(`${TE}.text_close`, "Close")} status={status}
        subtitle={t(`${TE}.text_travel_dialog_sub`, "Goes to your reporting manager, then finance. Amounts are in {currency}.", { currency: currency || t(`${TE}.text_currency_unknown`, "your entity currency") })}
        headerExtra={<PersonChip label={t(`${TE}.text_traveller`, "Traveller")} name={traveller ? `${traveller.firstName} ${traveller.lastName}` : existing?.employee?.name ?? context.employee?.name ?? null} meta={traveller ? [traveller.employeeCode] : []} locale={locale} hue={3} />}
        actions={<>
          <DialogButton onClick={onClose} disabled={pending}>{t(`${TE}.text_cancel`, "Cancel")}</DialogButton>
          <DialogButton onClick={() => void save(false)} disabled={pending}>{t(`${TE}.text_save_draft`, "Save draft")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent="success" busy={pending}>{pending ? t(`${TE}.text_working`, "Working…") : t(`${TE}.text_submit_for_approval`, "Submit for approval")}</DialogButton>
        </>}>
        <DialogBody asideLabel={t(`${TE}.text_trip_summary`, "Trip summary")} aside={<TravelSummary currency={currency} days={days} estimateMinor={estimateMinor} advanceMinor={advanceMinor} ceiling={ceiling}
          origin={values.origin} destination={values.destination} startDate={values.startDate} endDate={values.endDate} advancePercent={context.policy.advanceMaxPercent} />}>
          {serverError && <InlineError message={serverError} />}
          <DialogSection id="travel-s1" step={1} done={Boolean(values.requestType && values.transport)} title={t(`${TE}.text_section_trip`, "Trip type")}>
            <DialogGrid columns={context.capabilities.canFileOnBehalf && !existing ? 3 : 2}>
              {context.capabilities.canFileOnBehalf && !existing && (
                <FilledField as="select" id="travel-employeeId" label={t(`${TE}.text_traveller`, "Traveller")} value={values.employeeId} onChange={set("employeeId")} error={errors.employeeId} disabled={pending || people.state.status !== "ready"}
                  hint={t(`${TE}.text_traveller_hint`, "Leave as yourself, or file for an employee.")}>
                  <option value="">{context.employee?.name ?? t(`${TE}.text_myself`, "Myself")}</option>
                  {personList.filter((person) => person.id !== context.employee?.id).map((person) => <option key={person.id} value={person.id}>{`${person.firstName} ${person.lastName} (${person.employeeCode})`}</option>)}
                </FilledField>
              )}
              <FilledField as="select" ref={firstRef} id="travel-requestType" required label={t(`${TE}.text_request_type`, "Request type")} value={values.requestType} onChange={set("requestType")} error={errors.requestType} disabled={pending}>
                <option value="">{t(`${TE}.text_choose`, "Choose…")}</option>
                {context.requestTypes.map((type) => <option key={type} value={type}>{requestTypeLabel(t, type)}</option>)}
              </FilledField>
              <FilledField as="select" id="travel-transport" required label={t(`${TE}.text_transport`, "Travel mode")} value={values.transport} onChange={set("transport")} error={errors.transport} disabled={pending}>
                <option value="">{t(`${TE}.text_choose`, "Choose…")}</option>
                {context.transportModes.map((mode) => <option key={mode} value={mode}>{transportLabel(t, mode)}</option>)}
              </FilledField>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="travel-s2" step={2} done={Boolean(values.origin && values.destination && days)} title={t(`${TE}.text_section_route`, "Route and dates")}>
            <DialogGrid columns={2}>
              <FilledField id="travel-origin" required maxLength={120} label={t(`${TE}.text_from`, "From")} value={values.origin} onChange={set("origin")} error={errors.origin} disabled={pending} />
              <FilledField id="travel-destination" required maxLength={120} label={t(`${TE}.text_to`, "To")} value={values.destination} onChange={set("destination")} error={errors.destination} disabled={pending} />
              <FilledField id="travel-startDate" type="date" required label={t(`${TE}.text_start_date`, "Start date")} value={values.startDate} onChange={set("startDate")} error={errors.startDate} disabled={pending} />
              <FilledField id="travel-endDate" type="date" required min={values.startDate || undefined} label={t(`${TE}.text_end_date`, "Return date")} value={values.endDate} onChange={set("endDate")} error={errors.endDate} disabled={pending} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="travel-s3" step={3} done={estimateMinor !== null && advanceMinor !== null && !errors.advance} title={t(`${TE}.text_section_money`, "Cost and advance")}>
            <DialogGrid columns={2}>
              <FilledField id="travel-estimatedCost" inputMode="decimal" required label={t(`${TE}.text_estimated_cost`, "Estimated cost ({currency})", { currency })} value={values.estimatedCost} onChange={set("estimatedCost")} error={errors.estimatedCost} disabled={pending || !currency} />
              <FilledField id="travel-advance" inputMode="decimal" required label={t(`${TE}.text_advance_requested`, "Advance requested ({currency})", { currency })} value={values.advance} onChange={set("advance")} error={errors.advance} disabled={pending || !currency}
                hint={ceiling !== null ? t(`${TE}.text_advance_hint`, "Up to {amount} under the travel policy.", { amount: formatMoney(ceiling, currency, locale) }) : undefined} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="travel-s4" step={4} done={Boolean(values.purpose.trim() && values.contactPhone.trim())} title={t(`${TE}.text_section_purpose`, "Purpose and contact")} grow>
            <DialogGrid columns={2}>
              <FilledField id="travel-contactPhone" type="tel" required maxLength={30} label={t(`${TE}.text_contact_phone`, "Contact phone while travelling")} value={values.contactPhone} onChange={set("contactPhone")} error={errors.contactPhone} disabled={pending} />
              <FilledField id="travel-accommodation" maxLength={200} label={t(`${TE}.text_accommodation_optional`, "Accommodation (optional)")} value={values.accommodation} onChange={set("accommodation")} error={errors.accommodation} disabled={pending} />
              <GridFull>
                <FilledField as="textarea" id="travel-purpose" required rows={3} maxLength={500} label={t(`${TE}.text_purpose`, "Purpose of travel")} value={values.purpose} onChange={set("purpose")} error={errors.purpose} disabled={pending} />
              </GridFull>
            </DialogGrid>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
