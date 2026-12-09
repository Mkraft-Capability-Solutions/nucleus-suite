"use client";

import { Scale } from "lucide-react";
import { Callout, CheckList, FactList, Meter, SummaryHeadline, type CheckItem, type Fact } from "@/components/ui/dialog-kit";
import { NS, formatDate, formatNumber, type Translate } from "./api";
import { ACCIDENT_REQUIRED, type AccidentField, type AccidentForm } from "./accident-form";

/** Live summary beside the Form 18 form: what the notice will record, how complete it is and what still blocks it. */
export function AccidentSummary({ form, errors, blank, t, locale }: {
  form: AccidentForm;
  errors: Partial<Record<AccidentField, string>>;
  blank: number;
  t: Translate;
  locale: string;
}) {
  const total = ACCIDENT_REQUIRED.length;
  const filled = total - blank;
  const missing = t(`${NS}.acc_not_entered`, "Not entered yet");
  const text = (value: string) => value.trim() || missing;
  const lost = form.lostWorkdays.trim() !== "" && Number.isFinite(Number(form.lostWorkdays)) ? Number(form.lostWorkdays) : null;
  const when = formatDate(form.dateOfOccurrence || null, locale);

  const facts: Fact[] = [
    { id: "person", label: t(`${NS}.acc_step_person`, "Injured person"), value: form.injuredPersonName.trim() ? t(`${NS}.acc_person_value`, "{name} · {token}", { name: form.injuredPersonName.trim(), token: text(form.tokenNo) }) : missing, tone: form.injuredPersonName.trim() ? undefined : "muted" },
    { id: "when", label: t(`${NS}.acc_when`, "Date & time"), value: when ? (form.timeOfOccurrence ? t(`${NS}.acc_when_value`, "{date} · {time}", { date: when, time: form.timeOfOccurrence }) : when) : missing, tone: when ? undefined : "muted" },
    { id: "where", label: t(`${NS}.acc_place_short`, "Exact location"), value: text(form.exactPlace), tone: form.exactPlace.trim() ? undefined : "muted" },
    { id: "lost", label: t(`${NS}.acc_lost_short`, "Lost workdays"), value: lost === null ? missing : formatNumber(lost, locale, 1), tone: lost === null ? "muted" : undefined },
    {
      id: "notified", label: t(`${NS}.acc_notified`, "Notified to inspectorate on"),
      value: formatDate(form.inspectorateNotifiedOn || null, locale) ?? t(`${NS}.not_recorded`, "Not recorded"), tone: form.inspectorateNotifiedOn ? "ok" : "muted",
    },
  ];

  const dateIssue = errors.dateOfOccurrence && form.dateOfOccurrence ? errors.dateOfOccurrence : errors.inspectorateNotifiedOn;
  const checks: CheckItem[] = [
    blank > 0
      ? { id: "required", severity: "block", text: t(`${NS}.acc_check_missing`, "{count, plural, one {# required detail is missing.} other {# required details are missing.}}", { count: blank }) }
      : { id: "required", severity: "ok", text: t(`${NS}.acc_check_complete`, "Every required detail is entered.") },
    ...(dateIssue ? [{ id: "dates", severity: "block" as const, text: dateIssue }] : form.dateOfOccurrence ? [{ id: "dates", severity: "ok" as const, text: t(`${NS}.acc_check_dates`, "The dates are in order.") }] : []),
    ...(errors.lostWorkdays && form.lostWorkdays ? [{ id: "lost", severity: "block" as const, text: errors.lostWorkdays }] : []),
    ...(errors.age ? [{ id: "age", severity: "block" as const, text: errors.age }] : []),
    { id: "notifiable", severity: "info", text: t(`${NS}.acc_check_notifiable`, "Whether the accident is notifiable is decided from the lost workdays when the notice is recorded.") },
  ];

  return (
    <>
      <SummaryHeadline eyebrow={t(`${NS}.acc_sum_eyebrow`, "Required details")} value={formatNumber(filled, locale)}
        unit={t(`${NS}.acc_sum_of`, "of {total}", { total: formatNumber(total, locale) })} />
      <Meter value={filled / total} tone={blank === 0 ? "ok" : "warn"} label={t(`${NS}.acc_sum_eyebrow`, "Required details")}
        valueText={t(`${NS}.acc_sum_meter`, "{filled} of {total} required details entered", { filled, total })} />
      <FactList items={facts} label={t(`${NS}.acc_summary`, "Notice summary")} />
      <CheckList items={checks} label={t(`${NS}.acc_checks`, "Checks")} />
      <Callout tone="info" icon={Scale}>
        {t(`${NS}.acc_subtitle`, "Section 88, Factories Act 1948 · an injury keeping a worker away for more than 48 hours is notifiable. Legal interpretation to be confirmed by counsel.")}
      </Callout>
    </>
  );
}
