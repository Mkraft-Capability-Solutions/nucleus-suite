"use client";

import { useState, type Dispatch, type DragEvent, type SetStateAction } from "react";
import { FileText, Loader2, Sparkles, Upload, Wand2 } from "lucide-react";
import { RESUME_ACCEPT, readResumeFile, resumeFileKind } from "@/lib/resume/fileText";
import { FilledField } from "@/components/Common/FilledField";
import { RESUME_DOC_NOTE, RESUME_FAILURE_LABEL, RESUME_OCR_NOTE } from "./resumeLabels";
import styles from "../EmployeeCreationWizard.module.css";

type K = (key: string, fallback: string, params?: Record<string, string | number>) => string;

/**
 * What the resume step has read, kept by the wizard so it survives moving between steps: the text (from a
 * file or pasted), the file's name, and the caution to show with the filled values (text recognition or a
 * legacy .doc read).
 */
export type ResumeSource = { text: string; fileName: string; caution: string };
export const EMPTY_RESUME_SOURCE: ResumeSource = { text: "", fileName: "", caution: "" };

/**
 * Step 1: paste resume text or drop/choose a file. Files are read on this device (PDF text, Word,
 * OCR for images and scans); the text lands in the box so the person can see and correct it, then
 * `onRead` maps it into the form.
 */
export default function ResumePanel({ k, source, onSource, onRead, onSkip }: {
  k: K;
  source: ResumeSource;
  onSource: Dispatch<SetStateAction<ResumeSource>>;
  onRead: (text: string) => void;
  onSkip: () => void;
}) {
  const [busy, setBusy] = useState<"" | "file" | "ocr">("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const { text, fileName } = source;

  const readFile = async (file: File | undefined) => {
    if (!file || busy) return; // one file at a time (a drop while reading is ignored)
    onSource((prev) => ({ ...prev, fileName: file.name }));
    setError("");
    setBusy(resumeFileKind(file) === "image" ? "ocr" : "file");
    const result = await readResumeFile(file);
    setBusy("");
    if ("reason" in result) { setError(k(...RESUME_FAILURE_LABEL[result.reason])); return; }
    const caution = result.kind === "doc" ? k(...RESUME_DOC_NOTE) : result.ocr ? k(...RESUME_OCR_NOTE) : "";
    onSource({ text: result.text, fileName: file.name, caution });
    onRead(result.text);
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    void readFile(event.dataTransfer.files[0]);
  };

  return (
    <section className={`${styles.panel} ${styles.resume}`} aria-labelledby="ecw-resume-title">
      <header className={styles.resumeHead}>
        <span className={styles.resumeBadge} aria-hidden="true"><Sparkles size={22} /></span>
        <div>
          <h3 id="ecw-resume-title" className={styles.panelTitle}>{k("step_resume", "Start from a resume")}</h3>
          <p className={styles.lead}>{k("resume_lead_v2", "Drop a resume or paste its text. It is read on this device and nothing is uploaded. Every field we fill is highlighted for you to confirm, across every step.")}</p>
        </div>
      </header>

      <div className={styles.resumeGrid}>
        <label className={`${styles.drop} ${dragging ? styles.dropOn : ""}`} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
          <input type="file" accept={RESUME_ACCEPT} className={styles.srOnly} onChange={(e) => { void readFile(e.target.files?.[0]); e.target.value = ""; }} disabled={busy !== ""} />
          <span className={styles.dropIcon} aria-hidden="true">{busy ? <Loader2 size={28} className={styles.spin} /> : <Upload size={28} />}</span>
          <strong>{busy === "ocr" ? k("resume_reading_ocr", "Recognising text in the image…") : busy ? k("resume_reading", "Reading the file…") : k("resume_drop", "Drop a resume here or choose a file")}</strong>
          <span className={styles.dropHint}>{k("resume_types", "PDF, Word (.docx, .doc), text or image (PNG, JPG) up to 15 MB")}</span>
          {fileName && <span className={styles.dropFile}><FileText size={14} aria-hidden="true" />{fileName}</span>}
        </label>

        <div className={styles.pasteBox}>
          <FilledField as="textarea" id="ecw-resume-text" label={k("resume_text", "Resume text")} rows={11} value={text} onChange={(e) => { const value = e.target.value; onSource((prev) => ({ ...prev, text: value })); }} />
          <div className={styles.actions}>
            <button type="button" className={styles.btnPrimary} disabled={!text.trim() || busy !== ""} onClick={() => onRead(text)} aria-keyshortcuts="Control+Enter">
              <Wand2 size={16} aria-hidden="true" />{k("resume_autofill", "Autofill the form")}
            </button>
            <button type="button" className={styles.btnGhost} onClick={onSkip}>{k("resume_skip", "Skip and fill the form")}</button>
          </div>
        </div>
      </div>
      {error && <p className={styles.resumeNote} role="alert">{error}</p>}
    </section>
  );
}
