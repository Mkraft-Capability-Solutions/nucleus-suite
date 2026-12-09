"use client";

import { useState } from "react";
import { ChevronDown, Sparkles, TriangleAlert, X } from "lucide-react";
import { FIELD_BY_KEY } from "./fields";
import type { ResumeApplyResult } from "./resumeMap";
import { RESUME_EXTRA_LABEL } from "./resumeLabels";
import styles from "../EmployeeCreationWizard.module.css";

type K = (key: string, fallback: string, params?: Record<string, string | number>) => string;

/**
 * Outcome of reading a resume: how many fields and rows were filled (they are highlighted in the
 * form), values that differ from what was already typed (applied only on request), and details the
 * resume holds that this form has no field for.
 */
export default function ResumeSummary({ result, caution = "", k, onUse, onUseAll, onJump, onDismiss }: {
  result: ResumeApplyResult;
  /** How the file was read, when the values need extra care (text recognition, legacy .doc). */
  caution?: string;
  k: K;
  onUse: (key: string, value: string) => void;
  onUseAll: () => void;
  onJump: (key: string, section: string) => void;
  onDismiss: () => void;
}) {
  const [open, setOpen] = useState(result.conflicts.length > 0);
  const rows = Object.values(result.rowsAdded).reduce((sum, n) => sum + (n ?? 0), 0);
  const label = (key: string) => { const field = FIELD_BY_KEY.get(key); return field ? k(field.labelKey, field.fallback) : key; };
  const filledTotal = result.filled.length;
  const hasDetail = result.filled.length > 0 || result.conflicts.length > 0 || result.extras.length > 0;

  return (
    <section className={styles.resumeSummary} aria-labelledby="ecw-resume-sum" aria-live="polite">
      <div className={styles.resumeSumHead}>
        <span className={styles.resumeBadge} aria-hidden="true"><Sparkles size={18} /></span>
        <div className={styles.resumeSumText}>
          <strong id="ecw-resume-sum">
            {filledTotal + rows > 0
              ? k("resume_filled", "{fields, plural, one {# field} other {# fields}} and {rows, plural, one {# row} other {# rows}} filled from the resume. Review the highlighted values.", { fields: filledTotal, rows })
              : k("resume_none", "Nothing could be read from this text. Fill the form instead.")}
          </strong>
          {caution && <span className={styles.resumeCaution}><TriangleAlert size={14} aria-hidden="true" />{caution}</span>}
          {result.conflicts.length > 0 && <span className={styles.msg}>{k("resume_conflicts", "{n, plural, one {# value differs} other {# values differ}} from what you typed. Your entries were kept.", { n: result.conflicts.length })}</span>}
        </div>
        {hasDetail && (
          <button type="button" className={styles.btnGhost} aria-expanded={open} aria-controls="ecw-resume-detail" onClick={() => setOpen((v) => !v)}>
            {k("resume_details", "Details")}<ChevronDown size={16} aria-hidden="true" className={open ? styles.rot : ""} />
          </button>
        )}
        <button type="button" className={styles.iconBtn} onClick={onDismiss} aria-label={k("resume_dismiss", "Hide resume summary")}><X size={16} aria-hidden="true" /></button>
      </div>
      {open && (
        <div id="ecw-resume-detail" className={styles.resumeDetail}>
          {result.filled.length > 0 && (
            <ul className={styles.chips} aria-label={k("resume_filled_list", "Filled from the resume")}>
              {result.filled.map((key) => {
                const field = FIELD_BY_KEY.get(key);
                return <li key={key}><button type="button" className={styles.hit} onClick={() => field && onJump(key, field.section)}>{label(key)}</button></li>;
              })}
            </ul>
          )}
          {result.conflicts.length > 0 && (
            <div className={styles.conflicts}>
              <div className={styles.conflictHead}>
                <strong>{k("resume_conflict_title", "Different on the resume")}</strong>
                <button type="button" className={styles.btnGhost} onClick={onUseAll}>{k("resume_use_all", "Use all resume values")}</button>
              </div>
              <ul className={styles.conflictList}>
                {result.conflicts.map((conflict) => (
                  <li key={conflict.key} className={styles.conflictRow}>
                    <span className={styles.conflictName}>{label(conflict.key)}</span>
                    <span className={styles.conflictVals}>
                      <span>{k("resume_yours", "Yours: {value}", { value: conflict.current })}</span>
                      <span>{k("resume_theirs", "Resume: {value}", { value: conflict.proposed })}</span>
                    </span>
                    <button type="button" className={styles.btnGhost} onClick={() => onUse(conflict.key, conflict.proposed)}>{k("resume_use", "Use resume value")}</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {result.extras.length > 0 && (
            <div className={styles.extras}>
              <strong>{k("resume_extras", "Also on the resume (no field in this form)")}</strong>
              <dl className={styles.extraList}>
                {result.extras.map((extra) => (
                  <div key={extra.id} className={styles.extraRow}>
                    <dt>{k(...RESUME_EXTRA_LABEL[extra.id])}</dt>
                    <dd title={extra.value}>{extra.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

