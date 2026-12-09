"use client";

import { useState } from "react";
import { BadgeCheck, Download, Expand, FileWarning, History, ShieldX, Trash2, X } from "lucide-react";
import { Badge, Button, Details, IconButton, Field, SkeletonRows, Textarea, cx } from "@/design/redesign/ui";
import { formatBytes } from "@/lib/documents/file-types";
import { fileUrl } from "./data";
import { docStatus, type VaultDocument } from "./vault-model";
import { REJECTION_REASON_MIN, VERIFY_REASON_MIN, useVaultRecord, verifyDocument, type VerifyDecision } from "./vault-api";
import { ExpiryPill, KindIcon, STATUS_TONE } from "./VaultBrowser";
import { useVaultText } from "./vault-i18n";
import LargeViewer from "./LargeViewer";
import styles from "./Documents.module.css";
import { userErrorMessage } from "@/lib/errors/user-message";

/** Types the browser can show inline (the file route serves them with their own content type). */
const PREVIEWABLE = ["application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain"];

/**
 * The right-hand pane: inline preview, metadata, version history and audit trail
 * (GET /api/v1/documents/vault/{id}), and verification when the caller may write.
 */
export default function VaultDetail({ document, departmentName, today, canVerify, onClose, onDelete, onChanged, notify }: {
  document: VaultDocument; departmentName: string; today: string; canVerify: boolean;
  onClose: () => void; onDelete?: () => void; onChanged: () => void;
  notify: (tone: "success" | "error", title: string, message: string) => void;
}) {
  const { tx, txOr, date } = useVaultText();
  const record = useVaultRecord(document.id);
  const [decision, setDecision] = useState<VerifyDecision | null>(null);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [large, setLarge] = useState(false);
  const status = docStatus(document, today);
  const previewable = document.hasFile && document.mime !== null && PREVIEWABLE.includes(document.mime);

  async function submit() {
    if (!decision) return;
    const min = decision === "rejected" ? REJECTION_REASON_MIN : VERIFY_REASON_MIN;
    if (reason.trim().length < min) { setReasonError(tx("reason_min", { count: min })); return; }
    setBusy(true);
    try {
      await verifyDocument(document.id, decision, reason);
      notify("success", tx(decision === "verified" ? "verified_toast" : "rejected_toast"), document.title);
      setDecision(null); setReason(""); setReasonError(null);
      onChanged(); void record.mutate();
    } catch (error) {
      notify("error", tx("verify_failed"), userErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.detail} aria-labelledby="vault-detail-title">
      <header className={styles.detailHead}>
        <KindIcon mime={document.mime} size={20} className={styles.rowKind} />
        <div className={styles.detailTitles}>
          <h2 id="vault-detail-title" className={styles.detailTitle} title={document.title}>{document.title}</h2>
          <p className={styles.detailSub} title={`${document.employeeName} · ${document.type}`}>{document.employeeName} · {document.type}</p>
        </div>
        <IconButton icon={X} label={tx("close_detail")} onClick={onClose} />
      </header>
      <div className={styles.detailBadges}>
        <Badge tone={STATUS_TONE[status]} dot>{tx(`status_${status}`)}</Badge>
        <ExpiryPill expiresOn={document.expiresOn} today={today} />
      </div>
      <div className={styles.preview}>
        {previewable
          ? <iframe className={styles.previewFrame} src={fileUrl(document.id)} title={tx("preview_of", { title: document.title })} />
          : <div className={styles.previewFallback}><FileWarning size={28} aria-hidden="true" /><p>{tx(document.hasFile ? "preview_unsupported" : "no_file")}</p></div>}
      </div>
      <div className={styles.detailActions}>
        {document.hasFile && <Button icon={Download} onClick={() => { window.location.href = fileUrl(document.id, true); }}>{tx("download")}</Button>}
        {previewable && <Button variant="ghost" icon={Expand} onClick={() => setLarge(true)}>{tx("view_larger")}</Button>}
        {onDelete && <Button intent="danger" variant="ghost" icon={Trash2} onClick={onDelete}>{tx("delete")}</Button>}
      </div>

      {canVerify && status !== "replaced" && (
        <div className={styles.verify}>
          <h3 className={styles.detailHeading}>{tx("verify_heading")}</h3>
          <div className={styles.verifyButtons} role="group" aria-label={tx("verify_heading")}>
            <Button size="sm" icon={BadgeCheck} variant={decision === "verified" ? "primary" : "secondary"} aria-pressed={decision === "verified"} onClick={() => setDecision("verified")}>{tx("verify_accept")}</Button>
            <Button size="sm" icon={ShieldX} variant={decision === "rejected" ? "primary" : "secondary"} aria-pressed={decision === "rejected"} onClick={() => setDecision("rejected")}>{tx("verify_reject")}</Button>
          </div>
          {decision && (
            <>
              <Field id="vault-verify-reason" label={tx("verify_reason")} required error={reasonError} hint={tx("reason_min", { count: decision === "rejected" ? REJECTION_REASON_MIN : VERIFY_REASON_MIN })}>
                <Textarea id="vault-verify-reason" rows={2} maxLength={500} value={reason} aria-required="true" onChange={(event) => { setReason(event.target.value); setReasonError(null); }} />
              </Field>
              <div className={styles.verifyButtons}>
                <Button intent={decision === "rejected" ? "danger" : "success"} size="sm" variant="primary" loading={busy} onClick={() => void submit()}>{tx("verify_submit")}</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setDecision(null); setReason(""); setReasonError(null); }}>{tx("cancel")}</Button>
              </div>
            </>
          )}
        </div>
      )}

      <h3 className={styles.detailHeading}>{tx("details_heading")}</h3>
      <Details items={[
        { label: tx("field_person"), value: `${document.employeeName} (${document.employeeCode})` },
        { label: tx("field_company"), value: document.company },
        { label: tx("field_department"), value: departmentName },
        { label: tx("field_type"), value: document.type },
        { label: tx("field_classification"), value: document.classification ? txOr(`classification_${document.classification}`, document.classification) : null },
        { label: tx("field_number"), value: document.code },
        { label: tx("field_issued"), value: document.issuedOn ? date(document.issuedOn) : null },
        { label: tx("field_expires"), value: document.expiresOn ? date(document.expiresOn) : null },
        { label: tx("field_added"), value: document.uploadedBy ? tx("added_by", { date: date(document.uploadedAt), name: document.uploadedBy }) : date(document.uploadedAt) },
        { label: tx("field_source"), value: tx(`source_${document.source}`) },
        // A stored upload shows its file name and size; a document drawn when opened has neither and says what it is.
        { label: tx("field_file"), value: document.fileName ? `${document.fileName}${document.sizeBytes ? ` · ${formatBytes(document.sizeBytes)}` : ""}` : document.hasFile ? tx("generated_copy") : null },
        { label: tx("field_rejection"), value: record.data?.rejection_reason ?? null },
      ]} />

      <h3 className={styles.detailHeading}><History size={14} aria-hidden="true" />{tx("versions_heading")}</h3>
      {record.error ? <p className={styles.muted}>{tx("history_unavailable")} <button type="button" className={styles.linkButton} onClick={() => void record.mutate()}>{tx("retry")}</button></p>
        : !record.data ? <SkeletonRows rows={2} columns={2} />
        : record.data.versions.length === 0 ? <p className={styles.muted}>{tx("versions_empty")}</p>
        : (
          <ol className={styles.timeline}>
            {record.data.versions.map((version) => (
              <li key={version.id}>
                <span className={styles.rowName}>{tx("version_label", { version: version.attributes?.version ?? 1 })}</span>
                <span className={styles.rowSub}>{date(version.created_at)}{version.attributes?.file_name ? ` · ${version.attributes.file_name}` : ""}</span>
              </li>
            ))}
          </ol>
        )}

      <h3 className={styles.detailHeading}>{tx("audit_heading")}</h3>
      {record.data && (record.data.auditTrail.length === 0 ? <p className={styles.muted}>{tx("audit_empty")}</p> : (
        <ol className={cx(styles.timeline)}>
          {record.data.auditTrail.map((event) => (
            <li key={event.id}>
              <span className={styles.rowName}>{txOr(`audit_${event.action.replace(/\W+/g, "_")}`, event.action)}</span>
              <span className={styles.rowSub}>{date(event.created_at)}{event.reason ? ` · ${event.reason}` : ""}</span>
            </li>
          ))}
        </ol>
      ))}
      {large && document.mime && <LargeViewer title={document.title} subtitle={`${document.employeeName} · ${document.type}`} src={fileUrl(document.id)} mime={document.mime}
        downloadHref={document.hasFile ? fileUrl(document.id, true) : null} onClose={() => setLarge(false)} />}
    </section>
  );
}
