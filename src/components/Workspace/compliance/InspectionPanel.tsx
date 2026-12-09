"use client";

import { useState } from "react";
import { FileCheck, FileText } from "lucide-react";
import { launchAction } from "@/lib/action-launcher";
import styles from "../ComplianceView.module.css";
import { NS, formatDate, useT } from "./api";
import InspectionCloseDialog from "./InspectionCloseDialog";
import type { InspectionEntry } from "./types";

/**
 * Form 36 inspection book. New visits use the workspace "Record inspector entry" action, which posts to
 * POST /api/v1/compliance (action "inspector"); closing a visit certifies its directions as complied
 * (action "close_inspection").
 */

export default function InspectionPanel({ inspections, onChanged }: { inspections: InspectionEntry[]; onChanged: (message: string) => void }) {
  const { t, locale } = useT();
  const [closing, setClosing] = useState<InspectionEntry | null>(null);
  const nr = t(`${NS}.not_recorded`, "Not recorded");
  return (
    <div className={styles.cardPanel}>
      <div className={styles.panelHeader}>
        <div>
          <h3><FileText size={18} aria-hidden="true" /> {t(`${NS}.insp_title`, "Form 36: Factory inspection book")}</h3>
          <p>{t(`${NS}.insp_subtitle`, "Section 112, Factories Act 1948 · record of Inspector of Factories visits")}</p>
        </div>
        <button type="button" className={styles.btnSecondary} onClick={() => launchAction("inspector")}><FileCheck size={14} aria-hidden="true" />{t(`${NS}.insp_new`, "Record inspector entry")}</button>
      </div>
      {inspections.length === 0 && <p className={styles.stateNote}>{t(`${NS}.insp_empty`, "No inspection visits are recorded.")}</p>}
      {inspections.map((insp) => (
        <div key={insp.id} className={styles.inspectionCard}>
          <div className={styles.rowBetween}>
            <strong>{formatDate(insp.visitDate, locale) ?? nr} · {insp.authority}</strong>
            <span className={insp.status === "closed" ? styles.tagGreen : styles.tagBlue}>{insp.status === "closed" ? t(`${NS}.insp_closed`, "Closed") : t(`${NS}.insp_open`, "Open")}</span>
          </div>
          <div className={styles.metaLine}><strong>{t(`${NS}.insp_inspector`, "Visiting inspector")}:</strong> {insp.inspector}</div>
          <div className={styles.inspectionBody}>
            <div><strong>{t(`${NS}.insp_purpose`, "Purpose")}:</strong> {insp.purpose}</div>
            <div><strong>{t(`${NS}.insp_observations`, "Statutory observations")}:</strong> {insp.observations ?? nr}</div>
            <div><strong>{t(`${NS}.insp_directions`, "Remedial directions")}:</strong> {insp.remedialDirections ?? nr}</div>
          </div>
          <div className={styles.rowBetween}>
            <span className={styles.metaLine}>{t(`${NS}.insp_certifying`, "Certifying manager")}: {insp.certifyingManager ?? nr} · {t(`${NS}.insp_closure`, "Closure date")}: {formatDate(insp.closureDate, locale) ?? nr}</span>
            {insp.status === "open" && <button type="button" className={`${styles.btnSecondary} ${styles.smallBtn}`} onClick={() => setClosing(insp)}>{t(`${NS}.insp_close`, "Certify & close")}</button>}
          </div>
        </div>
      ))}
      {closing && <InspectionCloseDialog entry={closing} onClose={() => setClosing(null)} onSaved={() => { setClosing(null); onChanged(t(`${NS}.insp_closed_done`, "Inspection entry closed.")); }} />}
    </div>
  );
}
