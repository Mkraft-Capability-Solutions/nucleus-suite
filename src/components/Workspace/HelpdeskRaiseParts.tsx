"use client";

import { CheckList, Eyebrow, FactList, SummaryHeadline, type CheckItem, type DialogTone } from "@/components/ui/dialog-kit";
import type { Translate } from "./engagement-client";
import { HELPDESK_NS as NS, optionLabel, priorityLabel, type Option, type Priority } from "./helpdesk-model";

/** Validation and the live summary of the raise-ticket form (HelpdeskRaiseModal). */

export type RaiseDraft = { category: string; priority: Priority; subject: string; description: string };
export type RaiseErrors = Partial<Record<keyof RaiseDraft, string>>;

export const SUBJECT_MIN = 3;
export const SUBJECT_LIMIT = 200;
export const DESCRIPTION_MIN = 5;
export const DESCRIPTION_LIMIT = 4000;

export const PRIORITY_TONE: Record<Priority, DialogTone> = { low: "neutral", medium: "info", high: "warn", urgent: "danger" };

export function validateRaise(draft: RaiseDraft, t: Translate): RaiseErrors {
  const errors: RaiseErrors = {};
  if (!draft.category) errors.category = t(`${NS}.err_category`, "Choose a category.");
  if (draft.subject.trim().length < SUBJECT_MIN) errors.subject = t(`${NS}.err_subject`, "Enter a subject of at least 3 characters.");
  else if (draft.subject.trim().length > SUBJECT_LIMIT) errors.subject = t(`${NS}.err_subject_long`, "Keep the subject under 200 characters.");
  if (draft.description.trim().length < DESCRIPTION_MIN) errors.description = t(`${NS}.err_description`, "Describe the issue in at least 5 characters.");
  else if (draft.description.trim().length > DESCRIPTION_LIMIT) errors.description = t(`${NS}.err_description_long`, "Keep the description under 4000 characters.");
  return errors;
}

export function RaiseSummary({ draft, categories, hours, errors, t }: {
  draft: RaiseDraft;
  categories: Option[];
  hours: number | null;
  errors: RaiseErrors;
  t: Translate;
}) {
  const notSet = t(`${NS}.text_summary_not_set`, "Not chosen yet");
  const checks: CheckItem[] = (["category", "subject", "description"] as const).map((field) => (
    errors[field]
      ? { id: field, severity: "warn", text: errors[field] }
      : { id: field, severity: "ok", text: field === "category" ? t(`${NS}.check_category_ok`, "Category chosen.") : field === "subject" ? t(`${NS}.check_subject_ok`, "Subject entered.") : t(`${NS}.check_description_ok`, "Issue described.") }
  ));
  return (
    <>
      {hours !== null ? (
        <SummaryHeadline
          eyebrow={t(`${NS}.text_summary_response`, "First response due within")}
          value={t(`${NS}.text_summary_hours`, "{hours, plural, one {# hour} other {# hours}}", { hours })}
          caption={t(`${NS}.text_summary_caption`, "Service level for {priority} priority tickets.", { priority: priorityLabel(draft.priority, t) })}
        />
      ) : (
        <SummaryHeadline eyebrow={t(`${NS}.text_summary_eyebrow`, "New ticket")} value={priorityLabel(draft.priority, t)} caption={t(`${NS}.text_summary_no_sla`, "Response times are not configured for this organisation.")} />
      )}
      <Eyebrow>{t(`${NS}.text_summary_preview`, "Ticket preview")}</Eyebrow>
      <FactList items={[
        { id: "category", label: t(`${NS}.text_category`, "Category"), value: draft.category ? optionLabel(categories, draft.category, "category", t) : notSet, tone: draft.category ? undefined : "muted" },
        { id: "priority", label: t(`${NS}.text_priority`, "Priority"), value: priorityLabel(draft.priority, t) },
        { id: "subject", label: t(`${NS}.text_subject`, "Subject"), value: draft.subject.trim() || notSet, tone: draft.subject.trim() ? undefined : "muted" },
      ]} />
      <Eyebrow>{t(`${NS}.text_summary_checks`, "Checks")}</Eyebrow>
      <CheckList items={checks} label={t(`${NS}.text_summary_checks`, "Checks")} />
    </>
  );
}
