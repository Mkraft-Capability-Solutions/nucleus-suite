"use client";

import { useRef, useState } from "react";
import { ArrowRightLeft, BadgeCheck, BookUser, File as FileIcon, FileSignature, FolderInput, Stamp, Upload, type LucideIcon } from "lucide-react";
import { Callout, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, OptionalMark, PersonChip, StatTiles, type Choice, type DialogHue, type FootStatusValue } from "@/components/ui/dialog-kit";
import { FormProgressAside, type ProgressItem } from "@/core/form-engine";
import { FilledField } from "@/components/Common/FilledField";
import { useTranslation } from "@/context/I18nContext";
import { MAX_DOCUMENT_BYTES } from "@/lib/documents/file-types";
import { usePhotoEditor } from "@/components/PhotoEditor/usePhotoEditor";
import { CATEGORIES, VAULT_ACCEPT, VaultError, uploadToVault, type DocumentCategory } from "./people-data";
import { localizedUploadError } from "./storage-format";
import { DropZone, UploadDialog, fileFormat, formatFileSize } from "./UploadParts";
import { EXPIRING_CATEGORIES, VAULT_UPLOAD_ORDER, firstInvalid, validateVaultUpload, type VaultUploadField } from "./upload-validation";

const ALLOWED = ["application/pdf", "image/png", "image/jpeg", "image/webp"];
const TITLE_ID = "vault-upload-title";
const FIELD_ID: Record<VaultUploadField, string> = { category: "vault-category", file: "vault-file", expiryDate: "vault-expiry" };
const CATEGORY_LOOK: Record<DocumentCategory, { icon: LucideIcon; hue: DialogHue }> = {
  PASSPORT: { icon: BookUser, hue: 1 },
  VISA: { icon: Stamp, hue: 2 },
  WORK_PERMIT: { icon: BadgeCheck, hue: 3 },
  TRANSFER_ORDER: { icon: ArrowRightLeft, hue: 4 },
  CONTRACT: { icon: FileSignature, hue: 5 },
  OTHER: { icon: FileIcon, hue: 6 },
};

/**
 * Upload to one person's vault (kit "form"): the category as cards, the file in a drop zone, an optional title and
 * expiry; the summary shows what will be filed. One PDF or image, checked again by its bytes on the server.
 */
export default function VaultUploadModal({ employeeId, employeeName, onClose, onUploaded }: {
  employeeId: string; employeeName: string; onClose: () => void; onUploaded: (title: string, alertsRecomputed: boolean) => void;
}) {
  const { t, locale } = useTranslation();
  const [category, setCategory] = useState<DocumentCategory | "">("");
  const [title, setTitle] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileIssue, setFileIssue] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [attempted, setAttempted] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // One key per modal session, so a retried submit is not filed twice.
  const idempotencyKey = useRef(crypto.randomUUID());
  const today = new Date().toISOString().slice(0, 10);
  const photoEditor = usePhotoEditor();
  const dateText = (value: string) => new Intl.DateTimeFormat(locale || undefined, { day: "numeric", month: "short", year: "numeric" }).format(new Date(`${value}T00:00:00`));
  const categoryLabel = (entry: DocumentCategory) => t(`documents.category_${entry.toLowerCase()}`, entry.replace("_", " "));

  const rules = validateVaultUpload({ category, file, expiryDate }, today);
  const messages: Record<string, string> = {
    vault_category_required: t("documents.vault_category_required", "Choose a category."),
    vault_file_required: t("documents.vault_file_required", "Choose a file."),
    vault_expiry_past: t("documents.vault_expiry_past", "The expiry date has already passed."),
  };
  const errorOf = (field: VaultUploadField): string | undefined => {
    if (serverErrors[field]) return serverErrors[field];
    if (field === "file" && fileIssue) return fileIssue;
    const key = rules[field];
    if (!key || (!attempted && field !== "expiryDate")) return undefined;
    return messages[key];
  };
  const typeError = t("documents.vault_file_type", "Upload a PDF, PNG, JPEG or WebP file.");

  async function choose(picked: File | null) {
    setFileIssue(null);
    setServerErrors((current) => ({ ...current, file: "" }));
    if (!picked) return;
    if (!ALLOWED.includes(picked.type)) { setFileIssue(typeError); return; }
    // Images open in the on-device editor first; PDFs are used as chosen.
    const next = await photoEditor.editIfImage(picked, { kind: "photo", accept: ALLOWED.join(","), maxBytes: MAX_DOCUMENT_BYTES });
    if (!next) return;
    if (!ALLOWED.includes(next.type)) { setFileIssue(typeError); return; }
    if (next.size > MAX_DOCUMENT_BYTES) { setFileIssue(t("documents.vault_file_size", "Files are limited to {limit}.", { limit: formatFileSize(MAX_DOCUMENT_BYTES, locale) })); return; }
    setFile(next);
  }

  async function submit() {
    setAttempted(true);
    setFailure(null);
    const invalid = fileIssue ? "file" : firstInvalid(VAULT_UPLOAD_ORDER, rules);
    if (invalid || !category || !file) {
      window.requestAnimationFrame(() => document.getElementById(FIELD_ID[invalid ?? "category"])?.focus());
      return;
    }
    setBusy(true);
    try {
      const created = await uploadToVault(employeeId, { category, title, expiryDate: expiryDate || undefined, file }, idempotencyKey.current);
      onUploaded(created.title, created.alertsRecomputed);
    } catch (error) {
      const fieldErrors: Record<string, string> = {};
      if (error instanceof VaultError) for (const detail of error.details) fieldErrors[detail.field === "contentBase64" || detail.field === "fileName" ? "file" : detail.field] = error.message;
      setServerErrors(fieldErrors);
      setFailure((error instanceof VaultError ? localizedUploadError(error, (key, params) => t(key, params), locale) : null) ?? (error as Error).message);
      setBusy(false);
    }
  }

  const options: Array<Choice<DocumentCategory>> = CATEGORIES.map((entry) => ({ value: entry, label: categoryLabel(entry), icon: CATEGORY_LOOK[entry].icon, hue: CATEGORY_LOOK[entry].hue }));
  const items: ProgressItem[] = [
    { key: "category", label: t("documents.vault_category", "Category"), required: true, filled: Boolean(category), display: category ? categoryLabel(category) : undefined, error: errorOf("category") },
    { key: "file", label: t("documents.vault_file", "File"), required: true, filled: Boolean(file), display: file?.name, error: errorOf("file") },
    { key: "title", label: t("documents.vault_title", "Title"), required: false, filled: Boolean(title.trim()), display: title.trim(), error: serverErrors.title || undefined },
    { key: "expiry", label: t("documents.vault_expiry", "Expiry date"), required: false, filled: Boolean(expiryDate), display: expiryDate ? dateText(expiryDate) : undefined, error: errorOf("expiryDate") },
  ];
  const missing = items.filter((item) => item.required && !item.filled).length;
  const needsExpiry = Boolean(category) && EXPIRING_CATEGORIES.has(category) && !expiryDate;
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : busy ? { tone: "loading", text: t("documents.vault_foot_busy", "Uploading and checking the file…") }
    : missing > 0 ? { tone: "idle", text: t("documents.vault_foot_missing", "{count, plural, one {# required field is} other {# required fields are}} still empty.", { count: missing }) }
    : items.some((item) => item.error) ? { tone: "block", text: t("documents.vault_foot_invalid", "Fix the highlighted fields to upload.") }
    : { tone: needsExpiry ? "warn" : "ready", text: t("documents.vault_foot_ready", "{file} will be filed as {category} in {name}'s folder.", { file: file?.name ?? "", category: category ? categoryLabel(category) : "", name: employeeName }) };
  const optional = <OptionalMark>{t("documents.vault_optional", "(optional)")}</OptionalMark>;

  return (
    <>
      <UploadDialog labelledBy={TITLE_ID} busy={busy} editorOpen={photoEditor.open} onClose={onClose}>
        <DialogFrame
          titleId={TITLE_ID} icon={FolderInput} hue={4} title={t("documents.vault_upload_title", "Upload a document")}
          subtitle={t("documents.vault_upload_for", "Filed in {name}'s folder.", { name: employeeName })}
          headerExtra={<PersonChip label={t("documents.vault_person", "Employee")} name={employeeName || null} locale={locale} missingText={t("common.not_available", "Not available")} />}
          onClose={onClose} closeLabel={t("documents.vault_close", "Close")} closeDisabled={busy}
          onSubmit={(event) => { event.preventDefault(); void submit(); }}
          status={status}
          actions={<>
            <DialogButton onClick={onClose} disabled={busy}>{t("common.cancel", "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Upload} busy={busy}>{t("documents.vault_upload", "Upload")}</DialogButton>
          </>}
        >
          <DialogBody asideLabel={t("documents.vault_summary", "Upload summary")} aside={
            <FormProgressAside items={items} savedHeading={t("documents.vault_stored_heading", "What will be stored")}>
              {file ? (
                <StatTiles items={[
                  { id: "size", label: t("documents.vault_tile_size", "Size"), value: formatFileSize(file.size, locale), note: t("documents.vault_tile_limit", "Limit {limit}", { limit: formatFileSize(MAX_DOCUMENT_BYTES, locale) }) },
                  { id: "format", label: t("documents.vault_tile_format", "Format"), value: fileFormat(file) || t("common.not_available", "Not available") },
                ]} />
              ) : null}
              {needsExpiry ? <Callout tone="warn">{t("documents.vault_expiry_suggest", "Add the expiry date so the vault can warn before this document lapses.")}</Callout> : null}
            </FormProgressAside>
          }>
            {failure ? <InlineError message={failure} /> : null}
            <DialogSection id="vault-sec-category" step={1} done={Boolean(category)} title={t("documents.vault_category", "Category")}>
              <ChoiceCards name="vault-category" firstId={FIELD_ID.category} labelledBy="vault-sec-category" options={options} value={category}
                invalid={Boolean(errorOf("category"))}
                onChange={(value) => { setCategory(value); setServerErrors((current) => ({ ...current, category: "" })); }} />
              {errorOf("category") ? <InlineError message={errorOf("category")} /> : null}
            </DialogSection>
            <DialogSection id="vault-sec-file" step={2} done={Boolean(file) && !errorOf("file")} title={t("documents.vault_file", "File")}>
              <DropZone id={FIELD_ID.file} file={file} accept={VAULT_ACCEPT} locale={locale} hint={t("documents.vault_file_hint", "PDF, PNG, JPEG or WebP; up to 10 MB.")} error={errorOf("file")} disabled={busy}
                labels={{ drop: t("documents.vault_drop", "Drag a file here"), choose: t("documents.vault_choose", "Choose a file"), replace: t("documents.vault_replace", "Choose another"), remove: t("documents.vault_remove", "Remove"), ready: t("documents.vault_ready", "Ready to upload") }}
                onPick={(picked) => void choose(picked)} onClear={() => { setFile(null); setFileIssue(null); }} />
            </DialogSection>
            <DialogSection id="vault-sec-details" step={3} done={Boolean(title.trim() || expiryDate) && !errorOf("expiryDate")} title={t("documents.vault_details", "Details")}>
              <DialogGrid columns={2}>
                <FilledField id="vault-title" label={<>{t("documents.vault_title", "Title")} {optional}</>} value={title} maxLength={200} error={serverErrors.title || undefined} onChange={(event) => setTitle(event.target.value)} />
                <FilledField id={FIELD_ID.expiryDate} type="date" label={<>{t("documents.vault_expiry", "Expiry date")} {optional}</>} min={today} value={expiryDate} error={errorOf("expiryDate")}
                  hint={t("documents.vault_expiry_hint", "Passports, visas and permits: expiry alerts use this.")} onChange={(event) => setExpiryDate(event.target.value)} />
              </DialogGrid>
            </DialogSection>
          </DialogBody>
        </DialogFrame>
      </UploadDialog>
      {photoEditor.editor}
    </>
  );
}
