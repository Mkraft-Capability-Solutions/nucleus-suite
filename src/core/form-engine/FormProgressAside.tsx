"use client";

import type { ReactNode } from "react";
import { CheckList, Eyebrow, FactList, Meter, Pill, SummaryHeadline, type CheckItem } from "@/components/ui/dialog-kit";
import { useT } from "@/hooks/useT";
import { clipValue, summarizeProgress, type ProgressItem } from "./form-progress";
import styles from "./FormProgressAside.module.css";

export const FORM_PROGRESS_NS = "core.formEngine.FormProgress";

/**
 * The live summary column of a generic record form: required fields filled (figure + meter), what will be saved
 * (the values entered so far, formatted by the caller) and the checks still open (missing or invalid fields).
 * `children` go first — context the caller knows (the record, the person, the target).
 */
export function FormProgressAside({ items, children, savedHeading }: {
  items: ReadonlyArray<ProgressItem>;
  children?: ReactNode;
  /** Heading over the entered values; defaults to "What will be saved". */
  savedHeading?: ReactNode;
}) {
  const { t, locale } = useT();
  const summary = summarizeProgress(items);
  const number = new Intl.NumberFormat(locale);
  const togo = summary.missing.length + summary.invalid.length;
  const filledItems = items.filter((item) => item.filled && !item.skipped && item.display);
  const checks: CheckItem[] = [
    ...summary.invalid.map((item): CheckItem => ({ id: `invalid-${item.key}`, severity: "block", text: t(`${FORM_PROGRESS_NS}.check_invalid`, "{field}: {message}", { field: item.label, message: item.error ?? "" }) })),
    ...summary.missing.filter((item) => !item.error).map((item): CheckItem => ({ id: `missing-${item.key}`, severity: "warn", text: t(`${FORM_PROGRESS_NS}.check_missing`, "{field} is required.", { field: item.label }) })),
  ];
  if (checks.length === 0) checks.push({ id: "complete", severity: "ok", text: t(`${FORM_PROGRESS_NS}.check_complete`, "Every required field is complete.") });
  const valueText = summary.required > 0
    ? t(`${FORM_PROGRESS_NS}.meter_value`, "{filled} of {total} required fields filled", { filled: summary.requiredFilled, total: summary.required })
    : t(`${FORM_PROGRESS_NS}.meter_value_optional`, "{count, plural, one {# field} other {# fields}} filled", { count: summary.filled });

  return (
    <>
      {children}
      <div className={styles.block}>
        <SummaryHeadline
          eyebrow={t(`${FORM_PROGRESS_NS}.eyebrow`, "Completion")}
          value={summary.required > 0 ? t(`${FORM_PROGRESS_NS}.value_ratio`, "{filled}/{total}", { filled: number.format(summary.requiredFilled), total: number.format(summary.required) }) : number.format(summary.filled)}
          unit={summary.required > 0 ? t(`${FORM_PROGRESS_NS}.unit_required`, "required") : t(`${FORM_PROGRESS_NS}.unit_filled`, "filled")}
          pill={summary.complete
            ? <Pill tone="ok">{t(`${FORM_PROGRESS_NS}.pill_ready`, "Ready")}</Pill>
            : <Pill tone="warn">{t(`${FORM_PROGRESS_NS}.pill_to_go`, "{count, plural, one {# to go} other {# to go}}", { count: togo })}</Pill>}
        />
        <Meter value={summary.ratio} label={t(`${FORM_PROGRESS_NS}.meter_label`, "Form completion")} valueText={valueText} tone={summary.complete ? "ok" : undefined} />
      </div>
      <div className={styles.block}>
        <Eyebrow>{savedHeading ?? t(`${FORM_PROGRESS_NS}.saved_heading`, "What will be saved")}</Eyebrow>
        {filledItems.length > 0
          ? <FactList label={t(`${FORM_PROGRESS_NS}.saved_label`, "Values entered")} items={filledItems.map((item) => ({ id: item.key, label: item.label, value: <span title={item.display}>{clipValue(item.display ?? "")}</span> }))} />
          : <p className={styles.muted}>{t(`${FORM_PROGRESS_NS}.saved_empty`, "Nothing entered yet. Values appear here as you fill the form.")}</p>}
      </div>
      <div className={styles.block}>
        <Eyebrow>{t(`${FORM_PROGRESS_NS}.checks_heading`, "Checks")}</Eyebrow>
        <CheckList label={t(`${FORM_PROGRESS_NS}.checks_label`, "Open checks")} items={checks} />
      </div>
    </>
  );
}
