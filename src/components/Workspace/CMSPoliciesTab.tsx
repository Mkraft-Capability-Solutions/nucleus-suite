"use client";

import { useState, type FormEvent } from "react";
import { Download, FileText, Plus, UploadCloud } from "lucide-react";
import styles from "./CMSModal.module.css";
import { FilledField } from "@/components/Common/FilledField";
import { CMS_NS as NS } from "./CMSAnnouncementsTab";
import { failureMessage, fieldErrors, formatDate, sendJson, useSubmitKey, useT } from "./engagement-client";
import { userErrorMessage } from "@/lib/errors/user-message";

/**
 * Policy repository tab. Lists POLICY documents from GET /api/v1/documents/policies and uploads a PDF to the same
 * route (policy.manage, Idempotency-Key). Download fetches the stored file through
 * /api/v1/documents/{id}/download and surfaces the server's reason (for example, scan pending) on failure.
 */

export type PolicyDoc = { id: string; title: string; code: string | null; category: string; versionTag: string | null; department: string; effectiveFrom: string | null; fileName: string | null; sizeBytes: number | null; scan: string; uploadedAt: string };

type Draft = { title: string; code: string; category: string; versionTag: string; department: string; effectiveFrom: string };
type Errors = Partial<Record<keyof Draft | "file", string>>;

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export default function CMSPoliciesTab({ items, canManage, categories, departments, maxBytes, onChanged, onToast }: {
  items: PolicyDoc[];
  canManage: boolean;
  categories: string[];
  departments: string[];
  maxBytes: number;
  onChanged: () => Promise<void>;
  onToast: (title: string, message: string, tone: "success" | "error") => void;
}) {
  const { t, locale } = useT();
  const today = new Date().toISOString().slice(0, 10);
  const [draft, setDraft] = useState<Draft>({ title: "", code: "", category: categories[0] ?? "general", versionTag: "", department: "all", effectiveFrom: today });
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { keyFor, reset } = useSubmitKey();
  const categoryLabel = (code: string) => t(`${NS}.policy_category_${code}`, code);
  const sizeLabel = (bytes: number | null) => (bytes === null ? "" : new Intl.NumberFormat(locale || undefined, { style: "unit", unit: "kilobyte", maximumFractionDigits: 1 }).format(bytes / 1024));

  const validate = (): Errors => {
    const found: Errors = {};
    if (draft.title.trim().length < 3) found.title = t(NS, "err_policy_title");
    if (draft.code && !/^[A-Za-z0-9-]{2,40}$/.test(draft.code.trim())) found.code = t(NS, "err_policy_code");
    if (!draft.versionTag.trim()) found.versionTag = t(NS, "err_version");
    if (!draft.effectiveFrom) found.effectiveFrom = t(NS, "err_effective");
    if (!file) found.file = t(NS, "err_file");
    return found;
  };

  const pick = (selected: File | undefined, input: HTMLInputElement) => {
    if (!selected) return;
    if (selected.type !== "application/pdf" || selected.size > maxBytes) {
      setErrors({ ...errors, file: t(NS, "err_file_type", { size: sizeLabel(maxBytes) }) });
      input.value = "";
      return;
    }
    setErrors({ ...errors, file: undefined });
    setFile(selected);
  };

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first || !file) {
      document.getElementById(`cms-pol-${first}`)?.focus();
      return;
    }
    setBusy("upload");
    setFormError(null);
    const contentBase64 = await toBase64(file).catch(() => "");
    if (!contentBase64) {
      setBusy(null);
      setFormError(t(NS, "err_file_read"));
      return;
    }
    const payload = {
      title: draft.title.trim(), code: draft.code.trim() || undefined, category: draft.category, versionTag: draft.versionTag.trim(),
      department: draft.department, effectiveFrom: draft.effectiveFrom, fileName: file.name, mimeType: "application/pdf", contentBase64,
    };
    const result = await sendJson("POST", "/api/v1/documents/policies", payload, { idempotencyKey: keyFor({ ...payload, contentBase64: `${file.name}:${file.size}:${file.lastModified}` }) });
    setBusy(null);
    if (!result.ok) {
      setErrors(fieldErrors(result.details) as Errors);
      setFormError(failureMessage(result, t, t(NS, "text_upload_failed")));
      return;
    }
    reset();
    setDraft({ ...draft, title: "", code: "", versionTag: "" });
    setFile(null);
    onToast(t(NS, "text_uploaded_title"), t(NS, "text_uploaded_body", { title: payload.title }), "success");
    await onChanged();
  };

  const download = async (doc: PolicyDoc) => {
    setBusy(doc.id);
    try {
      const response = await fetch(`/api/v1/documents/${encodeURIComponent(doc.id)}/download`, { cache: "no-store" });
      if (!response.ok) {
        onToast(t(NS, "text_download_failed"), userErrorMessage({ status: response.status }), "error");
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = doc.fileName ?? `${doc.title}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      onToast(t(NS, "text_download_failed"), t("components.Workspace.common", "text_network_error"), "error");
    } finally {
      setBusy(null);
    }
  };

  const err = (field: keyof Errors) => errors[field] && <span id={`cms-pol-${field}-error`} className={styles.fieldError} role="alert">{errors[field]}</span>;

  return (
    <>
      {canManage ? (
        <form onSubmit={upload} className={styles.stack} noValidate>
          <div className={styles.formGrid}>
            <FilledField id="cms-pol-title" required label={t(NS, "text_policy_title")} value={draft.title} maxLength={200} onChange={(event) => setDraft({ ...draft, title: event.target.value })} error={errors.title} />
            <FilledField id="cms-pol-code" label={t(NS, "text_policy_code")} value={draft.code} maxLength={40} onChange={(event) => setDraft({ ...draft, code: event.target.value })} error={errors.code} />
            <FilledField as="select" id="cms-pol-category" required label={t(NS, "text_policy_category")} value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })}>
              {categories.map((code) => <option key={code} value={code}>{categoryLabel(code)}</option>)}
            </FilledField>
            <FilledField id="cms-pol-versionTag" required label={t(NS, "text_version_tag")} value={draft.versionTag} maxLength={20} onChange={(event) => setDraft({ ...draft, versionTag: event.target.value })} hint={t(NS, "text_version_placeholder")} error={errors.versionTag} />
            <FilledField as="select" id="cms-pol-department" label={t(NS, "text_department")} value={draft.department} onChange={(event) => setDraft({ ...draft, department: event.target.value })}>
              <option value="all">{t(NS, "text_all_departments")}</option>
              {departments.map((name) => <option key={name} value={name}>{name}</option>)}
            </FilledField>
            <FilledField id="cms-pol-effectiveFrom" type="date" required label={t(NS, "text_effective_from")} value={draft.effectiveFrom} onChange={(event) => setDraft({ ...draft, effectiveFrom: event.target.value })} error={errors.effectiveFrom} />
            <div className={`${styles.formGroup} ${styles.fullWidth}`}>
              <label className={styles.uploadDropzone}>
                <input id="cms-pol-file" type="file" accept="application/pdf,.pdf" aria-label={t(NS, "text_select_pdf")} onChange={(event) => pick(event.target.files?.[0], event.target)} />
                <UploadCloud size={32} className={styles.uploadIcon} aria-hidden="true" />
                <p>{file ? <strong className={styles.attached}>{t(NS, "text_attached", { name: file.name })}</strong> : t(NS, "text_drop_pdf")}</p>
                <span>{t(NS, "text_pdf_limits", { size: sizeLabel(maxBytes) })}</span>
              </label>
              {err("file")}
            </div>
          </div>
          {formError && <p className={styles.formError} role="alert">{formError}</p>}
          <div className={styles.actionsEnd}>
            <button type="submit" className={styles.btnPrimary} disabled={busy === "upload"}>
              <Plus size={16} aria-hidden="true" />{busy === "upload" ? t(NS, "text_uploading") : t(NS, "text_upload")}
            </button>
          </div>
        </form>
      ) : (
        <p className={styles.note}>{t(NS, "text_policy_read_only")}</p>
      )}

      <div className={styles.sectionDivider}>
        <h4 className={styles.existingTitle}><FileText size={16} aria-hidden="true" />{t(NS, "text_repository_count", { count: items.length })}</h4>
        {items.length === 0 && <p className={styles.note}>{t(NS, "text_no_policies")}</p>}
        <div className={styles.itemsList}>
          {items.map((doc) => (
            <div key={doc.id} className={styles.listItem}>
              <div className={styles.itemLeft}>
                <div className={styles.docIcon} aria-hidden="true">{t(NS, "text_pdf")}</div>
                <div className={styles.itemInfo}>
                  <h4>{doc.title}{doc.versionTag && <span className={styles.versionTag}>{doc.versionTag}</span>}{doc.scan !== "available" && <span className={styles.scanBadge}>{doc.scan === "pending_scan" ? t(NS, "text_scan_pending") : doc.scan === "quarantined" ? t(NS, "text_scan_quarantined") : t(NS, "text_scan_unknown")}</span>}</h4>
                  <p>{[categoryLabel(doc.category), doc.department === "all" ? t(NS, "text_all_departments") : doc.department, doc.effectiveFrom ? t(NS, "text_effective_on", { date: formatDate(doc.effectiveFrom, locale) }) : null, sizeLabel(doc.sizeBytes) || null].filter(Boolean).join(" · ")}</p>
                </div>
              </div>
              <div className={styles.itemActions}>
                <button type="button" className={styles.btnSecondary} onClick={() => void download(doc)} disabled={busy === doc.id}>
                  <Download size={14} aria-hidden="true" />{t(NS, "text_download")}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
