"use client";

import { useState, type ChangeEvent, type DragEvent } from "react";
import { Check, CircleAlert, CircleCheck, Clock, Download, FileSpreadsheet, UploadCloud } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { DialogButton, DialogSection, EmptyState, InlineError, StatTiles } from "@/components/ui/dialog-kit";
import { UNMAPPED, type ImportField } from "@/lib/bulk-import-fields";
import type { ParsedCsv } from "@/utils/csv";
import type { Translate } from "../workspaceHttp";
import { MAX_CSV_BYTES, formatBytes, outcomeOf, type BulkImportResult } from "./bulk-onboarding";
import styles from "../BulkOnboardingModal.module.css";

export const NS = "components.Workspace.BulkOnboardingModal";

export type AttachedFile = { name: string; size: number };

export function UploadStep({ t, locale, file, parsed, fieldCount, onFile, onTemplate }: {
  t: Translate; locale: string | undefined; file: AttachedFile | null; parsed: ParsedCsv; fieldCount: number;
  onFile: (file: File) => void; onTemplate: () => void;
}) {
  const [over, setOver] = useState(false);
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0];
    event.target.value = "";
    if (selected) onFile(selected);
  };
  const drop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setOver(false);
    const selected = event.dataTransfer.files?.[0];
    if (selected) onFile(selected);
  };
  return (
    <>
      <DialogSection id="bulk-upload-head" step={1} done={file !== null} title={t(`${NS}.text_upload_file`, "Upload File")}
        description={t(`${NS}.text_upload_limits`, "One CSV file with a header row, up to {size}.", { size: formatBytes(MAX_CSV_BYTES, locale) })}>
        <label className={styles.dropzone} data-over={over || undefined} onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}>
          <input id="bulk-onboarding-file" type="file" accept=".csv,text/csv" onChange={pick} aria-describedby="bulk-upload-head" />
          <span className={styles.dropIcon} aria-hidden="true"><UploadCloud size={30} /></span>
          <span className={styles.dropTitle}>{t(`${NS}.text_drag_and_drop_your_employee_csv_excel_fi`, "Drag and drop your employee CSV / Excel file here")}</span>
          <span className={styles.dropHint}>{t(`${NS}.text_or_browse`, "or click to choose a .csv file")}</span>
        </label>
        {file ? (
          <div className={styles.fileRow}>
            <span className={styles.fileIcon} aria-hidden="true"><FileSpreadsheet size={20} /></span>
            <span className={styles.fileText}>
              <span className={styles.fileName} title={file.name}>{file.name}</span>
              <span className={styles.fileMeta}>{t(`${NS}.text_file_meta`, "{size} · {rows, plural, one {# row} other {# rows}} · {columns, plural, one {# column} other {# columns}}", { size: formatBytes(file.size, locale), rows: parsed.rows.length, columns: parsed.headers.length })}</span>
            </span>
            <CircleCheck size={20} aria-hidden="true" />
          </div>
        ) : (
          <p className={styles.dropHint}>{t(`${NS}.text_no_file`, "No file attached yet.")}</p>
        )}
      </DialogSection>
      <DialogSection id="bulk-template-head" icon={Download} tone="info" title={t(`${NS}.text_need_the_official_bulk_onboarding_csv_fo`, "Need the official bulk onboarding CSV format?")}
        description={t(`${NS}.text_template_hint`, "Download a CSV with the {count} employee column headers.", { count: fieldCount })}
        action={<DialogButton icon={Download} onClick={onTemplate}>{t(`${NS}.text_download_template`, "Download Template")}</DialogButton>}>
        {null}
      </DialogSection>
    </>
  );
}

export function MapStep({ t, fields, headers, mappings, fieldLabel, onMap }: {
  t: Translate; fields: readonly ImportField[]; headers: readonly string[]; mappings: Record<string, string>; fieldLabel: (key: string) => string; onMap: (key: string, header: string) => void;
}) {
  return (
    <DialogSection id="bulk-map-head" step={2} done={fields.every((field) => !field.required || mappings[field.key])} title={t(`${NS}.text_map_fields`, "Map Fields")}
      description={t(`${NS}.text_mapping_hint`, "Choose the file column for each employee field. Columns with the same name are matched for you.")}>
      <div className={styles.tableWrap}>
        <table className={`${styles.table} ${styles.mapTable}`}>
          <thead>
            <tr>
              <th scope="col">{t(`${NS}.text_target_system_field`, "Target System Field")}</th>
              <th scope="col">{t(`${NS}.text_source_csv_column`, "Source CSV Column")}</th>
              <th scope="col">{t(`${NS}.text_match_status`, "Match Status")}</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((field) => {
              const header = mappings[field.key] ?? UNMAPPED;
              const tone = header ? "ok" : field.required ? "danger" : undefined;
              return (
                <tr key={field.key}>
                  <td className={styles.fieldName}>{fieldLabel(field.key)}{field.required ? " *" : ""}</td>
                  <td>
                    <FilledField as="select" compact id={`bulk-onboarding-map-${field.key}`} label={fieldLabel(field.key)} required={field.required} value={header} onChange={(event) => onMap(field.key, event.target.value)}>
                      <option value={UNMAPPED}>{t(`${NS}.text_--_ignore_column_--`, "-- Ignore Column --")}</option>
                      {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </FilledField>
                  </td>
                  <td>
                    <span className={styles.status} data-tone={tone}>
                      {header ? <><Check size={14} aria-hidden="true" />{t(`${NS}.text_mapped`, "Mapped")}</> : field.required ? <><CircleAlert size={14} aria-hidden="true" />{t(`${NS}.text_required_missing`, "Required, not mapped")}</> : t(`${NS}.text_not_mapped`, "Not mapped")}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </DialogSection>
  );
}

export function ValidateStep({ t, fields, records, preview, failure, fieldLabel, fileName }: {
  t: Translate; fields: readonly ImportField[]; records: ReadonlyArray<Record<string, string>>; preview: BulkImportResult | null; failure: string;
  fieldLabel: (key: string) => string; fileName: string;
}) {
  const notAvailable = t("common.not_available", "Not available");
  return (
    <DialogSection id="bulk-validate-head" step={3} done={preview !== null && preview.accepted > 0} title={t(`${NS}.text_validate_rows`, "Validate Rows")}
      description={t(`${NS}.text_preview_note`, "Checked by the server against required fields, formats and existing employee codes. Nothing is saved yet.")}>
      {failure ? <InlineError message={failure} /> : null}
      {preview ? (
        <StatTiles items={[
          { id: "rows", label: t(`${NS}.text_rows_in_file`, "Rows in {file}", { file: fileName }), value: String(records.length), icon: FileSpreadsheet },
          { id: "valid", label: t(`${NS}.text_valid_rows`, "Ready to create"), value: String(preview.accepted), icon: CircleCheck, tone: "ok" },
          { id: "rejected", label: t(`${NS}.text_rejected_rows`, "Rejected"), value: String(preview.rejected), icon: CircleAlert, tone: preview.rejected > 0 ? "danger" : undefined },
        ]} />
      ) : null}
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t(`${NS}.text_status`, "Status")}</th>
              {fields.map((field) => <th key={field.key} scope="col">{fieldLabel(field.key)}</th>)}
            </tr>
          </thead>
          <tbody>
            {records.map((row, index) => {
              const outcome = outcomeOf(preview, index);
              return (
                <tr key={index}>
                  <td>
                    {!outcome ? (
                      <span className={styles.status}><Clock size={14} aria-hidden="true" />{t(`${NS}.text_not_validated`, "Not validated")}</span>
                    ) : outcome.outcome === "rejected" ? (
                      <span className={styles.status} data-tone="danger" title={outcome.reason ?? undefined}><CircleAlert size={14} aria-hidden="true" /><span className={styles.reason}>{outcome.reason}</span></span>
                    ) : (
                      <span className={styles.status} data-tone="ok"><CircleCheck size={14} aria-hidden="true" />{t(`${NS}.text_valid`, "VALID")}</span>
                    )}
                  </td>
                  {fields.map((field) => <td key={field.key} className={row[field.key] ? undefined : styles.missing}>{row[field.key] ?? notAvailable}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </DialogSection>
  );
}

export function DoneStep({ t, result }: { t: Translate; result: BulkImportResult | null }) {
  if (!result) return null;
  const rejected = result.details.filter((detail) => detail.outcome === "rejected").slice(0, 50);
  return (
    <>
      <EmptyState icon={CircleCheck} tone={result.rejected > 0 ? "warn" : "ok"} title={t(`${NS}.text_import_done_title`, "Onboarding finished")}
        body={<span role="status">{t(`${NS}.text_import_done`, "{accepted} employees created, {rejected} rows rejected.", { accepted: result.accepted, rejected: result.rejected })}</span>} />
      <StatTiles items={[
        { id: "created", label: t(`${NS}.text_created_rows`, "Created"), value: String(result.accepted), icon: CircleCheck, tone: "ok" },
        { id: "rejected", label: t(`${NS}.text_rejected_rows`, "Rejected"), value: String(result.rejected), icon: CircleAlert, tone: result.rejected > 0 ? "danger" : undefined },
      ]} />
      {rejected.length > 0 ? (
        <DialogSection id="bulk-done-rejected" icon={CircleAlert} tone="danger" title={t(`${NS}.text_rejected_title`, "Rows to fix and upload again")}>
          <ul className={styles.rejectedList}>
            {rejected.map((detail) => <li key={detail.row}>{t(`${NS}.text_row_rejected`, "Row {row}: {reason}", { row: detail.row, reason: detail.reason ?? "" })}</li>)}
          </ul>
        </DialogSection>
      ) : null}
    </>
  );
}
