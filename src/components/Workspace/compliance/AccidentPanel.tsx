"use client";

import { useState } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2 } from "lucide-react";
import styles from "../ComplianceView.module.css";
import AccidentDialog from "./AccidentDialog";
import { NS, formatDate, formatNumber, useT } from "./api";
import type { AccidentNotice } from "./types";

/** Form 18 accident notices: list from GET /api/v1/compliance, new notice via POST /api/v1/compliance (action "accident"). */

export default function AccidentPanel({ accidents, onChanged }: { accidents: AccidentNotice[]; onChanged: (message: string) => void }) {
  const { t, locale } = useT();
  const [open, setOpen] = useState(false);
  const nr = t(`${NS}.not_recorded`, "Not recorded");
  return (
    <div className={styles.cardPanel}>
      <div className={styles.panelHeader}>
        <div>
          <h3><AlertTriangle size={18} aria-hidden="true" /> {t(`${NS}.acc_title`, "Form 18: Notice of accidents and dangerous occurrences")}</h3>
          <p>{t(`${NS}.acc_subtitle`, "Section 88, Factories Act 1948 · an injury keeping a worker away for more than 48 hours is notifiable. Legal interpretation to be confirmed by counsel.")}</p>
        </div>
        <button type="button" className={styles.btnPrimary} onClick={() => setOpen(true)}><AlertTriangle size={14} aria-hidden="true" />{t(`${NS}.acc_new`, "Record Form 18 notice")}</button>
      </div>
      {accidents.length === 0 && <p className={styles.stateNote}>{t(`${NS}.acc_empty`, "No accident notices are recorded.")}</p>}
      {accidents.map((acc) => (
        <div key={acc.id} className={styles.incidentCard}>
          <div className={styles.incidentHeader}>
            <div className={styles.incidentTitle}>
              <AlertCircle size={18} aria-hidden="true" />
              <span>{acc.injuredPersonName} ({acc.tokenNo})</span>
            </div>
            {acc.inspectorateNotifiedOn ? (
              <span className={styles.tagGreen}><CheckCircle2 size={12} aria-hidden="true" />{t(`${NS}.acc_notified_on`, "Notified to inspectorate on {date}", { date: formatDate(acc.inspectorateNotifiedOn, locale) ?? "" })}</span>
            ) : (
              <span className={acc.notifiable ? styles.tagAmber : styles.tagBlue}>{acc.notifiable ? t(`${NS}.acc_notify_pending`, "Notifiable: inspectorate notice not recorded") : t(`${NS}.acc_not_notifiable`, "Recorded (not notifiable)")}</span>
            )}
          </div>
          <div className={styles.incidentMeta}>
            <div className={styles.incidentMetaItem}><span>{t(`${NS}.acc_when`, "Date & time")}</span><strong>{formatDate(acc.dateOfOccurrence, locale) ?? nr}{acc.timeOfOccurrence ? ` · ${acc.timeOfOccurrence}` : ""}</strong></div>
            <div className={styles.incidentMetaItem}><span>{t(`${NS}.acc_place_short`, "Exact location")}</span><strong>{acc.exactPlace}</strong></div>
            <div className={styles.incidentMetaItem}><span>{t(`${NS}.acc_occupation_age`, "Occupation & age")}</span><strong>{acc.occupation}{acc.age !== null ? ` · ${t(`${NS}.years_value`, "{n} yrs", { n: acc.age })}` : ""}{acc.sex ? ` · ${acc.sex}` : ""}</strong></div>
            <div className={styles.incidentMetaItem}><span>{t(`${NS}.acc_lost_short`, "Lost workdays")}</span><strong>{acc.lostWorkdays === null ? nr : formatNumber(acc.lostWorkdays, locale, 1)}</strong></div>
          </div>
          <div className={styles.inspectionBody}>
            <div><strong>{t(`${NS}.acc_injury`, "Nature of injury")}:</strong> {acc.natureOfInjury}</div>
            <div><strong>{t(`${NS}.acc_cause`, "Immediate cause")}:</strong> {acc.causeOfAccident ?? nr}</div>
            <div><strong>{t(`${NS}.acc_remedial`, "Remedial actions mandated")}:</strong> {acc.remedialActions}</div>
            <div className={styles.metaLine}>{t(`${NS}.acc_officer`, "Investigating safety officer")}: {acc.investigatingOfficer ?? nr}</div>
          </div>
        </div>
      ))}
      {open && <AccidentDialog onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onChanged(t(`${NS}.acc_saved`, "Form 18 notice recorded.")); }} />}
    </div>
  );
}
