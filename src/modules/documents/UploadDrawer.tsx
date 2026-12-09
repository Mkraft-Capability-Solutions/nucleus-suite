"use client";

import { useRef, useState } from "react";
import { FileUp, Upload } from "lucide-react";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, OptionalMark, PersonChip, StatTiles, type FootStatusValue } from "@/components/ui/dialog-kit";
import { FormProgressAside, type ProgressItem } from "@/core/form-engine";
import { FilledField } from "@/components/Common/FilledField";
import { ACCEPT, MAX_DOCUMENT_BYTES, formatBytes } from "@/lib/documents/file-types";
import { usePhotoEditor } from "@/components/PhotoEditor/usePhotoEditor";
import { useTranslation } from "@/context/I18nContext";
import { ApiError, uploadDocument, type LibraryTree } from "./data";
import { localizedUploadError } from "./storage-format";
import { departmentLabel } from "./vault-model";
import { useDepartmentNames } from "./vault-api";
import { VAULT_NS, useVaultText } from "./vault-i18n";
import { DropZone, UploadDialog, fileFormat, formatFileSize } from "./UploadParts";
import { LIBRARY_UPLOAD_ORDER, firstInvalid, validateLibraryUpload, type LibraryUploadField } from "./upload-validation";

const TITLE_ID = "upload-document-title";
const FIELD_ID: Record<LibraryUploadField, string> = { person: "upload-person", file: "upload-file", type: "upload-type", title: "upload-title", issued: "upload-issued", expires: "upload-expires" };

/**
 * Add a document to a person's folder (kit "form"). HR picks the person (the open folder's person is chosen
 * already); everyone else adds to their own folder. The summary shows what will be stored; the server checks the
 * file by its bytes and re-checks every field.
 */
export default function UploadDrawer({ tree, defaultEmployee, initialFile = null, onClose, onUploaded, onFailed }: {
  tree: LibraryTree; defaultEmployee: string | null; initialFile?: File | null; onClose: () => void;
  onUploaded: (title: string, verification: string, employeeId: string) => void; onFailed?: (message: string) => void;
}) {
  const { tx, date } = useVaultText();
  const { t, locale } = useTranslation();
  const L = (key: string, fallback: string, params?: Record<string, string | number>) => t(`${VAULT_NS}.${key}`, fallback, params ?? {});
  // One key per logical upload: a retry of the same submit reuses it; changing what is sent starts a new upload.
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const names = useDepartmentNames();
  const deptName = (raw: string) => departmentLabel(raw, names).name;
  const oversize = (candidate: File | null) => Boolean(candidate && candidate.size > MAX_DOCUMENT_BYTES);
  const selfOnly = tree.reach.write === "self";
  const [employeeId, setEmployeeId] = useState(selfOnly ? tree.me ?? "" : defaultEmployee ?? "");
  const [typeId, setTypeId] = useState("");
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [number, setNumber] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(oversize(initialFile) ? null : initialFile);
  const [fileIssue, setFileIssue] = useState<string | null>(initialFile && oversize(initialFile) ? tx("upload_too_large", { name: initialFile.name, size: formatBytes(initialFile.size) }) : null);
  const [attempted, setAttempted] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const photoEditor = usePhotoEditor();

  const people = tree.companies.flatMap((company) => company.departments.flatMap((department) => department.employees.map((employee) => ({ ...employee, company: company.name, department: deptName(department.name) }))));
  const person = people.find((entry) => entry.id === employeeId);
  const typeName = tree.types.find((entry) => entry.id === typeId)?.name ?? "";
  const suggested = typeName && person ? `${typeName} – ${person.name}` : "";
  const finalTitle = (titleTouched ? title : title || suggested).trim();
  const today = new Date().toISOString().slice(0, 10);
  const groups = tree.companies.flatMap((company) => company.departments.map((department) => ({ label: `${company.name} · ${deptName(department.name)}`, employees: department.employees })));

  const rules = validateLibraryUpload({ employeeId, typeId, title: finalTitle, file, issuedOn, expiresOn }, today);
  const errorOf = (field: LibraryUploadField): string | undefined => {
    if (field === "file" && fileIssue) return fileIssue;
    const key = rules[field];
    // Date order problems show at once; missing values only after the first submit.
    if (!key || (!attempted && field !== "issued" && field !== "expires")) return undefined;
    return tx(key);
  };

  async function choose(picked: File | null) {
    setFileIssue(null);
    setFailure(null);
    if (!picked) return;
    // Photos and scans open in the on-device editor; other files are used as chosen.
    const next = await photoEditor.editIfImage(picked, { kind: "photo", accept: ACCEPT, maxBytes: MAX_DOCUMENT_BYTES });
    if (!next) return;
    if (next.size > MAX_DOCUMENT_BYTES) { setFileIssue(tx("upload_too_large", { name: next.name, size: formatBytes(next.size) })); return; }
    setFile(next);
  }

  async function submit() {
    setFailure(null);
    setAttempted(true);
    const invalid = fileIssue ? "file" : firstInvalid(LIBRARY_UPLOAD_ORDER, rules);
    if (invalid || !file) {
      window.requestAnimationFrame(() => document.getElementById(FIELD_ID[invalid ?? "file"])?.focus());
      return;
    }
    setBusy(true);
    try {
      const signature = [employeeId, typeId, finalTitle, number, issuedOn, expiresOn, file.name, file.size, file.lastModified].join("|");
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      const created = await uploadDocument({ employeeId, documentTypeId: typeId, title: finalTitle, documentNumber: number, issuedOn, expiresOn, file }, attempt.current.key);
      attempt.current = null;
      onUploaded(finalTitle, created.verification, employeeId);
    } catch (cause) {
      const message = (cause instanceof ApiError ? localizedUploadError(cause, (key, params) => t(key, params), locale) : null) ?? (cause as Error).message;
      setFailure(message);
      onFailed?.(message);
      setBusy(false);
    }
  }

  const items: ProgressItem[] = [
    { key: "person", label: tx(selfOnly ? "upload_folder" : "field_person"), required: true, filled: Boolean(person), display: person ? `${person.name} · ${person.department}` : undefined, error: errorOf("person") },
    { key: "file", label: tx("field_file"), required: true, filled: Boolean(file), display: file?.name, error: errorOf("file") },
    { key: "type", label: tx("field_type"), required: true, filled: Boolean(typeId), display: typeName, error: errorOf("type") },
    { key: "title", label: tx("field_title"), required: true, filled: Boolean(finalTitle), display: finalTitle, error: errorOf("title") },
    { key: "number", label: tx("field_number"), required: false, filled: Boolean(number.trim()), display: number.trim() },
    { key: "issued", label: tx("field_issued"), required: false, filled: Boolean(issuedOn), display: issuedOn ? date(issuedOn) : undefined, error: errorOf("issued") },
    { key: "expires", label: tx("field_expires"), required: false, filled: Boolean(expiresOn), display: expiresOn ? date(expiresOn) : undefined, error: errorOf("expires") },
  ];
  const missing = items.filter((item) => item.required && !item.filled).length;
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : busy ? { tone: "loading", text: L("upload_foot_busy", "Uploading and checking the file…") }
    : missing > 0 ? { tone: "idle", text: L("upload_foot_missing", "{count, plural, one {# required field is} other {# required fields are}} still empty.", { count: missing }) }
    : items.some((item) => item.error) ? { tone: "block", text: L("upload_foot_invalid", "Fix the highlighted fields to upload.") }
    : { tone: "ready", text: L("upload_foot_ready", "“{title}” will be filed in {name}'s folder.", { title: finalTitle, name: person?.name ?? "" }) };
  const optional = <OptionalMark>{L("optional", "(optional)")}</OptionalMark>;

  return (
    <>
      <UploadDialog labelledBy={TITLE_ID} busy={busy} editorOpen={photoEditor.open} onClose={onClose}>
        <DialogFrame
          titleId={TITLE_ID} icon={FileUp} hue={4} title={tx("upload_title")} subtitle={tx(selfOnly ? "upload_desc_self" : "upload_desc_all")}
          headerExtra={<PersonChip label={tx("field_person")} name={person?.name ?? null} meta={[person?.designation, person?.department]} locale={locale} missingText={L("upload_no_person", "No folder chosen yet")} />}
          onClose={onClose} closeLabel={L("close", "Close")} closeDisabled={busy}
          onSubmit={(event) => { event.preventDefault(); void submit(); }}
          status={status}
          actions={<>
            <DialogButton onClick={onClose} disabled={busy}>{tx("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Upload} busy={busy}>{tx("upload")}</DialogButton>
          </>}
        >
          <DialogBody asideLabel={L("upload_summary", "Upload summary")} aside={
            <FormProgressAside items={items} savedHeading={L("upload_stored_heading", "What will be stored")}>
              {file ? (
                <StatTiles items={[
                  { id: "size", label: L("upload_tile_size", "Size"), value: formatFileSize(file.size, locale), note: L("upload_tile_limit", "Limit {limit}", { limit: formatFileSize(MAX_DOCUMENT_BYTES, locale) }) },
                  { id: "format", label: L("upload_tile_format", "Format"), value: fileFormat(file) || tx("none") },
                ]} />
              ) : null}
              <Callout tone="info">{L("upload_bytes_note", "The server checks the file by its contents; a renamed or unsupported file is refused.")}</Callout>
            </FormProgressAside>
          }>
            {failure ? <InlineError message={failure} /> : null}
            <DialogSection id="upload-sec-folder" step={1} done={Boolean(person)} title={L("upload_sec_folder", "Whose folder")} description={selfOnly ? undefined : tx("upload_person_hint")}>
              {selfOnly ? (
                <FilledField id={FIELD_ID.person} label={tx("upload_folder")} value={person ? `${person.name} · ${person.department}` : tx("upload_your_folder")} readOnly />
              ) : (
                <FilledField as="select" id={FIELD_ID.person} label={tx("field_person")} required error={errorOf("person")} hint={person ? `${person.company} · ${person.department}` : undefined} value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
                  <option value="">{tx("upload_choose_person")}</option>
                  {groups.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} ({employee.code}){employee.former ? ` · ${tx("former")}` : ""}</option>)}
                    </optgroup>
                  ))}
                </FilledField>
              )}
            </DialogSection>
            <DialogSection id="upload-sec-file" step={2} done={Boolean(file) && !fileIssue} title={tx("field_file")}>
              <DropZone id={FIELD_ID.file} file={file} accept={ACCEPT} locale={locale} hint={tx("upload_file_hint")} error={errorOf("file")} disabled={busy}
                labels={{ drop: L("upload_drop_here", "Drag a file here"), choose: tx("upload_choose_file"), replace: tx("upload_choose_another"), remove: L("upload_remove", "Remove"), ready: L("upload_ready", "Ready to upload") }}
                onPick={(picked) => void choose(picked)} onClear={() => { setFile(null); setFileIssue(null); }} />
            </DialogSection>
            <DialogSection id="upload-sec-details" step={3} done={Boolean(typeId && finalTitle) && !errorOf("issued") && !errorOf("expires")} title={L("upload_sec_details", "Document details")}>
              <DialogGrid columns={2}>
                <FilledField as="select" id={FIELD_ID.type} label={tx("field_type")} required error={errorOf("type")} value={typeId} onChange={(event) => setTypeId(event.target.value)}>
                  <option value="">{tx("upload_choose_type")}</option>
                  {tree.types.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </FilledField>
                <FilledField id={FIELD_ID.title} label={tx("field_title")} required error={errorOf("title")} hint={tx("upload_title_hint")} value={titleTouched ? title : title || suggested} maxLength={200} onChange={(event) => { setTitleTouched(true); setTitle(event.target.value); }} />
                <FilledField id="upload-number" label={<>{tx("field_number")} {optional}</>} value={number} maxLength={60} onChange={(event) => setNumber(event.target.value)} />
                <FilledField id={FIELD_ID.issued} type="date" label={<>{tx("field_issued")} {optional}</>} max={today} error={errorOf("issued")} value={issuedOn} onChange={(event) => setIssuedOn(event.target.value)} />
                <FilledField id={FIELD_ID.expires} type="date" label={<>{tx("field_expires")} {optional}</>} hint={tx("upload_expiry_hint")} error={errorOf("expires")} min={issuedOn || undefined} value={expiresOn} onChange={(event) => setExpiresOn(event.target.value)} />
              </DialogGrid>
            </DialogSection>
          </DialogBody>
        </DialogFrame>
      </UploadDialog>
      {photoEditor.editor}
    </>
  );
}
