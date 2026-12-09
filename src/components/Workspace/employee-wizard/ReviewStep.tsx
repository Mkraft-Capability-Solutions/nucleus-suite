"use client";

import { useState } from "react";
import { CircleAlert, CircleCheck, ListPlus } from "lucide-react";
import type { Translate } from "../onboarding/api";
import type { EmployeeOption } from "../onboarding/EmployeePicker";
import { ROW_GROUPS, SECTIONS, type FormValues, type Row, type RowGroupId, type Rows, type Scalar } from "./fields";
import { WIZARD_GROUPS, type GroupId, type WizardSection } from "./steps";
import FieldControl, { WIZARD_NS, type ReferenceOptions } from "./FieldControl";
import RowsEditor from "./RowsEditor";
import { hueStyle, sectionMeta } from "./sectionMeta";
import { fieldError, isRequired, type Status } from "./validation";
import { FilledField } from "@/components/Common/FilledField";
import styles from "../EmployeeCreationWizard.module.css";

/** Open issues per section id (missing + invalid). */
export function issuesBySection(status: Status): Map<string, number> {
  const counts = new Map<string, number>();
  for (const issue of [...status.missing, ...status.invalid]) counts.set(issue.section, (counts.get(issue.section) ?? 0) + 1);
  return counts;
}

/**
 * Step 2 of the approved design: the "what still needs you" bar (count, next missing field, jump to
 * any field) above every section of the active group, each a titled card with its fields in one grid.
 */
export default function ReviewStep(props: {
  values: FormValues; rows: Rows; manager: EmployeeOption | null; status: Status; rowErrors: Record<string, string>;
  touched: Record<string, boolean>; fromResume: Record<string, boolean>; reference: ReferenceOptions; mode: "create" | "edit";
  excludeIds: readonly string[]; today: string; t: Translate;
  onChange: (key: string, value: Scalar) => void; onManager: (value: EmployeeOption | null) => void; onBlur: (key: string) => void;
  onRows: (group: RowGroupId, rows: Row[]) => void; onNextMissing: () => void; onJump: (key: string, section: string) => void;
  activeGroup: GroupId;
  /** Rows added from the resume per group (the card is marked so they are reviewed). */
  resumeRows?: Partial<Record<RowGroupId, number>>;
}) {
  const { values, rows, status, t } = props;
  const k = (key: string, fallback: string, params?: Record<string, string | number>) => t(`${WIZARD_NS}.${key}`, fallback, params);
  const [query, setQuery] = useState("");
  const left = status.missing.length + status.invalid.length;
  const needle = query.trim().toLowerCase();
  const hits = needle ? SECTIONS.flatMap((s) => s.fields.map((f) => ({ f, s }))).filter(({ f }) => k(f.labelKey, f.fallback).toLowerCase().includes(needle)).slice(0, 12) : [];
  const counts = issuesBySection(status);
  const group = WIZARD_GROUPS.find((item) => item.id === props.activeGroup) ?? WIZARD_GROUPS[0]!;

  const sectionState = (section: WizardSection) => {
    const todo = counts.get(section.id) ?? 0;
    if (todo) return { tone: "todo" as const, text: k("to_do", "{n} to do", { n: todo }) };
    if (section.kind === "rows") return { tone: "rows" as const, text: k("rows_count", "{n, plural, one {# row} other {# rows}}", { n: rows[section.id as RowGroupId].length }) };
    return { tone: "done" as const, text: k("complete", "Complete") };
  };

  const renderBody = (section: WizardSection) => {
    if (section.kind === "rows") {
      const rowGroup = ROW_GROUPS.find((item) => item.id === section.id);
      if (!rowGroup) return null;
      return <RowsEditor group={rowGroup} rows={rows[rowGroup.id]} errors={props.rowErrors} t={t} onChange={(next) => props.onRows(rowGroup.id, next)} />;
    }
    const fieldSection = SECTIONS.find((item) => item.id === section.id);
    if (!fieldSection) return null;
    return (
      <div className={styles.grid}>
        {fieldSection.fields.filter((f) => !f.visibleWhen || f.visibleWhen(values)).map((field) => (
          <FieldControl key={field.key} field={field} value={values[field.key]} required={isRequired(field, values)}
            error={fieldError(field, values, t, props.today, props.manager)} showError={Boolean(props.touched[field.key])}
            fromResume={Boolean(props.fromResume[field.key])} locked={props.mode === "edit" && Boolean(field.lockedOnEdit)}
            reference={props.reference} manager={props.manager} excludeIds={props.excludeIds} t={t}
            onChange={props.onChange} onManager={props.onManager} onBlur={props.onBlur} />
        ))}
      </div>
    );
  };

  return (
    <div className={styles.review}>
      <section className={styles.queue} aria-labelledby="ecw-queue-title">
        <div className={styles.queueCount}>
          <span className={`${styles.qn} ${left === 0 ? styles.qnDone : ""}`} aria-live="polite">{left}</span>
          <span className={styles.queueText}>
            <span id="ecw-queue-title" className={styles.queueTitle}>{k("step_review", "Review what needs you")}</span>
            <span className={styles.msg}>{left === 0 ? k("queue_clear", "All clear. Ready to submit.") : k("queue_left", "{missing} missing, {invalid} to fix", { missing: status.missing.length, invalid: status.invalid.length })}</span>
          </span>
        </div>
        <button type="button" className={styles.btnPrimary} onClick={props.onNextMissing} disabled={left === 0}>{k("next_missing", "Next missing field")}</button>
        <div className={styles.queueFind}>
          <FilledField compact id="ecw-find" type="search" label={k("jump", "Jump to any field")} hint={k("jump_placeholder", "Type a field name…")} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {hits.length > 0 && (
          <ul className={styles.hits} aria-label={k("jump", "Jump to any field")}>
            {hits.map(({ f, s }) => (
              <li key={f.key}>
                <button type="button" className={styles.hit} onClick={() => { setQuery(""); props.onJump(f.key, s.id); }}>
                  <span className={styles.hitName}>{k(f.labelKey, f.fallback)}</span>
                  <span className={styles.hitSec}>{k(s.titleKey, s.fallback)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <h3 className={styles.srOnly}>{k(group.titleKey, group.fallback)}</h3>
      {group.sections.map((section) => {
        const state = sectionState(section);
        const StateIcon = state.tone === "todo" ? CircleAlert : state.tone === "rows" ? ListPlus : CircleCheck;
        const meta = sectionMeta(section.id);
        const fromResumeRows = section.kind === "rows" ? props.resumeRows?.[section.id as RowGroupId] ?? 0 : 0;
        return (
          <section key={section.id} id={`ecw-sec-${section.id}`} tabIndex={-1} className={styles.sec} aria-labelledby={`ecw-sec-title-${section.id}`}>
            <header className={styles.secHead}>
              <span className={styles.secIcon} style={hueStyle(meta)} aria-hidden="true"><meta.icon size={18} /></span>
              <h4 id={`ecw-sec-title-${section.id}`} className={styles.secTitle}>
                {k(section.titleKey, section.fallback)}
                {fromResumeRows > 0 && <span className={styles.from}>{k("rows_from_resume", "{n, plural, one {# row} other {# rows}} from resume", { n: fromResumeRows })}</span>}
              </h4>
              <span className={`${styles.secState} ${styles[`tone_${state.tone}`]}`}><StateIcon size={14} aria-hidden="true" />{state.text}</span>
            </header>
            {renderBody(section)}
          </section>
        );
      })}
    </div>
  );
}
