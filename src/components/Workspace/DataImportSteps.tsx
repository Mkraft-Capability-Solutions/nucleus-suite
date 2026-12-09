"use client";

import { useState, type DragEvent } from "react";
import { CalendarDays, Clock, Download, FileSpreadsheet, ListChecks, UploadCloud, UserSearch, Users, type LucideIcon } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  Callout, CheckList, ChoiceCards, DialogButton, DialogSection, EmptyState, Eyebrow, FactList, InlineError, Meter, Pill, StatTiles, SummaryHeadline,
  type CheckItem, type Choice, type DialogHue,
} from "@/components/ui/dialog-kit";
import { useT } from "@/hooks/useT";
import { IMPORT_FIELDS, IMPORT_TYPES, UNMAPPED, type ImportType } from "@/lib/bulk-import-fields";
import { FIELD_NS, IMPORT_NS as NS, PREVIEW_ROWS, REJECTED_LIST_MAX, type DataImportState } from "./useDataImport";
import styles from "./DataImportModal.module.css";

const TYPE_LOOK: Record<ImportType, { icon: LucideIcon; hue: DialogHue }> = {
  employee: { icon: Users, hue: 1 },
  attendance: { icon: Clock, hue: 2 },
  leave: { icon: CalendarDays, hue: 3 },
  candidates: { icon: UserSearch, hue: 4 },
};

export function UploadStep({ s }: { s: DataImportState }) {
  const { t } = useT();
  const [dragging, setDragging] = useState(false);
  const options: Array<Choice<ImportType>> = IMPORT_TYPES.map((type) => ({
    value: type,
    label: t(`${FIELD_NS}.type_${type}`, type),
    description: t(`${FIELD_NS}.type_${type}_desc`, type),
    meta: t(`${NS}.text_type_fields`, "{count, plural, one {# field} other {# fields}}, {required} required", { count: IMPORT_FIELDS[type].length, required: IMPORT_FIELDS[type].filter((field) => field.required).length }),
    icon: TYPE_LOOK[type].icon,
    hue: TYPE_LOOK[type].hue,
  }));
  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    s.readFile(event.dataTransfer.files?.[0]);
  };
  return (
    <>
      <DialogSection id="data-import-type-head" step={1} done title={t(`${NS}.text_choose_type`, "What are you importing?")}>
        <ChoiceCards name="data-import-type" labelledBy="data-import-type-head" firstId="data-import-type" options={options} value={s.importType} onChange={s.chooseType} />
      </DialogSection>
      <DialogSection id="data-import-template-head" step={2} done={s.file.rows.length > 0} title={t(`${NS}.text_template_title`, "Need the column layout?")}
        description={t(`${NS}.text_template_hint`, "Download a CSV with the {count} column headers for this type.", { count: s.fields.length })}
        action={<DialogButton variant="ghost" icon={Download} onClick={s.downloadTemplate}>{t(`${NS}.text_download_template`, "Download template")}</DialogButton>}>
        <div className={styles.columns}>
          {s.fields.map((field) => <Pill key={field.key} tone={field.required ? "info" : "neutral"}>{s.fieldLabel(field.key)}{field.required ? " *" : ""}</Pill>)}
        </div>
      </DialogSection>
      <DialogSection id="data-import-file-head" step={3} done={s.file.rows.length > 0} grow title={t(`${NS}.text_choose_file`, "Choose a CSV file")}>
        <label className={styles.drop} data-dragging={dragging || undefined} data-filled={s.file.rows.length > 0 || undefined}
          onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
          <input type="file" accept=".csv,text/csv" className={styles.fileInput} onChange={(event) => { s.readFile(event.target.files?.[0]); event.target.value = ""; }} />
          <span className={styles.dropIcon} aria-hidden="true">{s.file.rows.length > 0 ? <FileSpreadsheet size={28} /> : <UploadCloud size={28} />}</span>
          <span className={styles.dropTitle}>{s.fileName || t(`${NS}.text_drop_title`, "Drop a CSV here or choose a file")}</span>
          <span className={styles.dropHint}>
            {s.fileName
              ? t(`${NS}.text_attached_summary`, "{file}: {rows} rows, {columns} columns", { file: s.fileName, rows: s.file.rows.length, columns: s.file.headers.length })
              : t(`${NS}.text_drop_hint`, "A header row and at least one data row. Comma separated, UTF-8.")}
          </span>
        </label>
      </DialogSection>
    </>
  );
}

export function MapStep({ s }: { s: DataImportState }) {
  const { t } = useT();
  return (
    <DialogSection id="data-import-map-head" step={1} done={s.missing.length === 0} grow title={t(`${NS}.step_map`, "Map fields")} description={t(`${NS}.text_mapping_hint`, "Choose the file column for each field. Columns with the same name are matched for you.")}>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t(`${NS}.text_col_field`, "Field")}</th>
              <th scope="col">{t(`${NS}.text_col_source`, "Column in your file")}</th>
              <th scope="col">{t(`${NS}.DataImportModal_text_20`, "Mapping Status")}</th>
            </tr>
          </thead>
          <tbody>
            {s.fields.map((field) => {
              const header = s.mappings[field.key] ?? UNMAPPED;
              const sample = header ? s.file.rows[0]?.[header] : "";
              return (
                <tr key={field.key}>
                  <th scope="row" className={styles.fieldName}>{s.fieldLabel(field.key)}{field.required ? <span className={styles.req} aria-hidden="true"> *</span> : null}</th>
                  <td>
                    <FilledField as="select" compact id={`data-import-map-${field.key}`} label={s.fieldLabel(field.key)} required={field.required} value={header} onChange={(event) => s.mapField(field.key, event.target.value)}>
                      <option value={UNMAPPED}>{t(`${NS}.text_not_mapped`, "Not mapped")}</option>
                      {s.file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </FilledField>
                    {sample ? <p className={styles.sample} title={sample}>{t(`${NS}.text_first_value`, "First row: {value}", { value: sample })}</p> : null}
                  </td>
                  <td>
                    {header
                      ? <Pill tone="ok">{t(`${NS}.text_mapped`, "Mapped")}</Pill>
                      : field.required
                        ? <Pill tone="danger">{t(`${NS}.text_required_missing`, "Required, not mapped")}</Pill>
                        : <Pill tone="neutral">{t(`${NS}.DataImportModal_text_23`, "Ignored")}</Pill>}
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

export function ReviewStep({ s, onRetry }: { s: DataImportState; onRetry: () => void }) {
  const { t, locale } = useT();
  const n = new Intl.NumberFormat(locale);
  const outcome = (index: number) => s.preview?.details.find((detail) => detail.row === index + 1);
  return (
    <>
      <DialogSection id="data-import-check-head" step={1} done={Boolean(s.preview)} title={t(`${NS}.text_check_heading`, "Server check")}>
        {s.previewError
          ? <InlineError message={s.previewError} action={<DialogButton variant="ghost" onClick={onRetry} disabled={s.busy}>{t(`${NS}.text_retry`, "Try again")}</DialogButton>} />
          : s.preview ? (
            <StatTiles items={[
              { id: "rows", label: t(`${NS}.text_tile_rows`, "Rows in file"), value: n.format(s.records.length), icon: FileSpreadsheet },
              { id: "valid", label: t(`${NS}.text_valid`, "Valid"), value: n.format(s.preview.accepted), tone: "ok" },
              { id: "rejected", label: t(`${NS}.text_tile_rejected`, "Rejected"), value: n.format(s.preview.rejected), tone: s.preview.rejected > 0 ? "danger" : "neutral" },
              { id: "mapped", label: t(`${NS}.text_tile_mapped`, "Fields mapped"), value: t(`${NS}.text_ratio`, "{done} of {total}", { done: s.mappedFields.length, total: s.fields.length }), icon: ListChecks },
            ]} />
          ) : null}
        <Callout tone="info">{t(`${NS}.text_preview_note`, "Checked by the server. Nothing is saved yet.")}</Callout>
      </DialogSection>
      <DialogSection id="data-import-rows-head" step={2} done={Boolean(s.preview)} grow title={t(`${NS}.text_preview_rows`, "First {count} rows", { count: Math.min(PREVIEW_ROWS, s.records.length) })}>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{t(`${NS}.DataImportModal_text_30`, "Status")}</th>
                {s.mappedFields.map((field) => <th key={field.key} scope="col">{s.fieldLabel(field.key)}</th>)}
              </tr>
            </thead>
            <tbody>
              {s.records.slice(0, PREVIEW_ROWS).map((row, index) => {
                const result = outcome(index);
                return (
                  <tr key={index}>
                    <td>
                      {!result ? <Pill tone="neutral">{t(`${NS}.text_not_validated`, "Not validated")}</Pill>
                        : result.outcome === "rejected" ? <Pill tone="danger" title={result.reason}>{result.reason ?? t(`${NS}.text_tile_rejected`, "Rejected")}</Pill>
                          : <Pill tone="ok">{t(`${NS}.text_valid`, "Valid")}</Pill>}
                    </td>
                    {s.mappedFields.map((field) => <td key={field.key}>{row[field.key] ?? t("common.not_available", "Not available")}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DialogSection>
    </>
  );
}

export function ResultStep({ s }: { s: DataImportState }) {
  const { t, locale } = useT();
  const report = s.importResult;
  if (!report) return null;
  const rejected = report.details.filter((detail) => detail.outcome === "rejected").slice(0, REJECTED_LIST_MAX);
  return (
    <DialogSection id="data-import-result-head" icon={ListChecks} tone={report.rejected > 0 ? "warn" : "ok"} grow title={t(`${NS}.text_import_done_title`, "Import finished")}>
      <SummaryHeadline eyebrow={t(`${FIELD_NS}.type_${s.importType}`, s.importType)} value={new Intl.NumberFormat(locale).format(report.accepted)} unit={t(`${NS}.text_unit_imported`, "imported")}
        pill={report.rejected > 0 ? <Pill tone="warn">{t(`${NS}.text_rejected_count`, "{count} rejected", { count: report.rejected })}</Pill> : <Pill tone="ok">{t(`${NS}.text_all_imported`, "All rows imported")}</Pill>}
        caption={t(`${NS}.text_import_done`, "{accepted} imported, {rejected} rejected.", { accepted: report.accepted, rejected: report.rejected })} />
      {rejected.length > 0
        ? <CheckList label={t(`${NS}.text_rejected_rows`, "Rejected rows")} items={rejected.map((detail) => ({ id: `row-${detail.row}`, severity: "block", text: t(`${NS}.text_row_rejected`, "Row {row}: {reason}", { row: detail.row, reason: detail.reason ?? "" }) }))} />
        : <EmptyState icon={ListChecks} tone="ok" title={t(`${NS}.text_all_imported`, "All rows imported")} body={t(`${NS}.text_result_body`, "The records are available in their module now.")} />}
    </DialogSection>
  );
}

/** Live summary beside every step: type, file, mapping completeness and the server's verdict. */
export function ImportAside({ s }: { s: DataImportState }) {
  const { t, locale } = useT();
  const n = new Intl.NumberFormat(locale);
  const required = s.fields.filter((field) => field.required);
  const requiredMapped = required.length - s.missing.length;
  const checks: CheckItem[] = [];
  if (s.file.rows.length === 0) checks.push({ id: "file", severity: "warn", text: t(`${NS}.text_no_file`, "No file attached yet.") });
  if (s.file.rows.length > 0 && s.missing.length > 0) checks.push({ id: "map", severity: "block", text: t(`${NS}.text_map_required`, "Map every required field: {fields}", { fields: s.missing.map(s.fieldLabel).join(", ") }) });
  if (s.previewError) checks.push({ id: "preview", severity: "block", text: s.previewError });
  if (s.preview && s.preview.rejected > 0) checks.push({ id: "rejected", severity: "warn", text: t(`${NS}.text_check_rejected`, "{count, plural, one {# row will be skipped} other {# rows will be skipped}}; fix them in the file to import them too.", { count: s.preview.rejected }) });
  if (s.preview && s.preview.accepted > 0) checks.push({ id: "ready", severity: "ok", text: t(`${NS}.text_check_ready`, "{count, plural, one {# row is ready to import} other {# rows are ready to import}}.", { count: s.preview.accepted }) });
  if (checks.length === 0) checks.push({ id: "next", severity: "info", text: t(`${NS}.text_check_validate`, "Validate the file to see which rows can be imported.") });
  return (
    <>
      <SummaryHeadline eyebrow={t(`${NS}.text_summary_eyebrow`, "Import summary")} value={n.format(s.records.length)} unit={t(`${NS}.text_unit_rows`, "rows")}
        pill={<Pill hue={TYPE_LOOK[s.importType].hue}>{t(`${FIELD_NS}.type_${s.importType}`, s.importType)}</Pill>}
        caption={s.fileName || t(`${NS}.text_no_file`, "No file attached yet.")} />
      <div className={styles.asideBlock}>
        <Eyebrow>{t(`${NS}.text_required_mapped`, "Required fields mapped")}</Eyebrow>
        <Meter value={required.length ? requiredMapped / required.length : 1} label={t(`${NS}.text_required_mapped`, "Required fields mapped")}
          valueText={t(`${NS}.text_ratio`, "{done} of {total}", { done: requiredMapped, total: required.length })} tone={s.missing.length === 0 ? "ok" : "warn"} />
        <FactList items={[
          { id: "required", label: t(`${NS}.text_required_mapped`, "Required fields mapped"), value: t(`${NS}.text_ratio`, "{done} of {total}", { done: requiredMapped, total: required.length }), tone: s.missing.length === 0 ? "ok" : "warn" },
          { id: "columns", label: t(`${NS}.text_columns_in_file`, "Columns in file"), value: n.format(s.file.headers.length) },
          { id: "valid", label: t(`${NS}.text_valid`, "Valid"), value: s.preview ? n.format(s.preview.accepted) : t(`${NS}.text_not_validated`, "Not validated"), tone: s.preview ? "ok" : "muted" },
          { id: "rejected", label: t(`${NS}.text_tile_rejected`, "Rejected"), value: s.preview ? n.format(s.preview.rejected) : t(`${NS}.text_not_validated`, "Not validated"), tone: s.preview && s.preview.rejected > 0 ? "danger" : "muted" },
        ]} />
      </div>
      <div className={styles.asideBlock}>
        <Eyebrow>{t(`${NS}.text_checks`, "Checks")}</Eyebrow>
        <CheckList items={checks} />
      </div>
    </>
  );
}
