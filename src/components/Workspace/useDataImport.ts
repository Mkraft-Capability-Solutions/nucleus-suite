"use client";

import { useRef, useState } from "react";
import { useHRMS } from "@/context/HRMSContext";
import { useT } from "@/hooks/useT";
import { parseCsv, type ParsedCsv } from "@/utils/csv";
import { downloadCSVTemplate } from "@/utils/exportUtils";
import { IMPORT_FIELDS, IMPORT_TYPES, autoMapColumns, mapRecords, missingRequired, type ImportType } from "@/lib/bulk-import-fields";

export const IMPORT_NS = "components.Workspace.DataImportModal";
export const FIELD_NS = "components.Workspace.ImportFields";
export const PREVIEW_ROWS = 5;
/** Rejected rows listed on the result step; the server report keeps the rest. */
export const REJECTED_LIST_MAX = 50;

export type ImportStep = 1 | 2 | 3 | 4;
export type RowOutcome = { row: number; outcome: "created" | "rejected" | string; reason?: string };
export type ImportReport = { accepted: number; rejected: number; details: RowOutcome[] };
type ToastTone = "info" | "success" | "warning" | "error";
type Hrms = {
  showToast: (title: string, message: string, tone: ToastTone) => void;
  ingestMappedData: (type: ImportType, records: Array<Record<string, string>>, fileName: string) => void;
};

const EMPTY_FILE: ParsedCsv = { headers: [], rows: [] };
const initialType = (preset: string | undefined): ImportType => (IMPORT_TYPES.find((type) => type === preset) ?? IMPORT_TYPES[0] ?? "employee");

/**
 * State and server calls of the bulk import wizard (POST /api/v1/bulk-import): choose the type, read a CSV in the
 * browser, map its columns, validate with a dry run, import with one Idempotency-Key (reused on retry).
 */
export function useDataImport(isOpen: boolean, initialPreset: string | undefined, onClose: () => void) {
  const { t } = useT();
  const { showToast, ingestMappedData } = useHRMS() as unknown as Hrms;
  const [step, setStep] = useState<ImportStep>(1);
  const [importType, setImportType] = useState<ImportType>(() => initialType(initialPreset));
  const [fileName, setFileName] = useState("");
  const [file, setFile] = useState<ParsedCsv>(EMPTY_FILE);
  const [mappings, setMappings] = useState<Record<string, string>>(() => autoMapColumns(IMPORT_FIELDS[initialType(initialPreset)], []));
  const [preview, setPreview] = useState<ImportReport | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [importResult, setImportResult] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const idempotencyKey = useRef<string | null>(null);

  // Re-opening with a different preset selects that type (state adjusted during render, no effect).
  const presetKey = isOpen ? initialPreset || "" : "";
  const [appliedPreset, setAppliedPreset] = useState(presetKey);
  if (presetKey !== appliedPreset) {
    setAppliedPreset(presetKey);
    const preset = IMPORT_TYPES.find((type) => type === presetKey);
    if (preset) {
      setImportType(preset);
      setMappings(autoMapColumns(IMPORT_FIELDS[preset], file.headers));
    }
  }

  const fields = IMPORT_FIELDS[importType];
  const fieldLabel = (key: string) => t(`${FIELD_NS}.field_${key}`, key);
  const missing = missingRequired(fields, mappings);
  const records = mapRecords(file.rows, mappings);
  const mappedFields = fields.filter((field) => mappings[field.key]);

  const invalidate = () => {
    setPreview(null);
    setPreviewError("");
    idempotencyKey.current = null;
  };

  const chooseType = (type: ImportType) => {
    setImportType(type);
    setMappings(autoMapColumns(IMPORT_FIELDS[type], file.headers));
    invalidate();
  };

  const mapField = (key: string, header: string) => {
    setMappings((previous) => ({ ...previous, [key]: header }));
    invalidate();
  };

  const downloadTemplate = () => {
    downloadCSVTemplate(t(`${FIELD_NS}.template_file_${importType}`, `${importType}_template.csv`), fields.map((field) => field.key));
    showToast(t(`${IMPORT_NS}.toast_template_title`, "Template downloaded"), t(`${IMPORT_NS}.toast_template_body`, "{count} columns, headers only.", { count: fields.length }), "info");
  };

  const readFile = (selected: File | undefined) => {
    if (!selected) return;
    const reader = new FileReader();
    reader.onerror = () => showToast(t(`${IMPORT_NS}.toast_invalid_title`, "File not read"), t(`${IMPORT_NS}.toast_unreadable`, "The file could not be read."), "error");
    reader.onload = (event) => {
      const text = event.target?.result;
      if (typeof text !== "string") return;
      const parsed = parseCsv(text);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        showToast(t(`${IMPORT_NS}.toast_invalid_title`, "File not read"), t(`${IMPORT_NS}.toast_invalid_body`, "The CSV needs a header row and at least one data row."), "warning");
        return;
      }
      setFileName(selected.name);
      setFile(parsed);
      setMappings(autoMapColumns(fields, parsed.headers));
      invalidate();
      showToast(t(`${IMPORT_NS}.toast_parsed_title`, "File attached"), t(`${IMPORT_NS}.toast_parsed_body`, "{rows} rows and {columns} columns read from {file}.", { rows: parsed.rows.length, columns: parsed.headers.length, file: selected.name }), "info");
    };
    reader.readAsText(selected);
  };

  const send = async (dryRun: boolean): Promise<{ ok: true; data: ImportReport } | { ok: false; message: string }> => {
    if (!dryRun && !idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (!dryRun && idempotencyKey.current) headers["Idempotency-Key"] = idempotencyKey.current;
    const response = await fetch("/api/v1/bulk-import", { method: "POST", headers, body: JSON.stringify({ importType, records, fileName, dryRun }) }).catch(() => null);
    const payload = response ? ((await response.json().catch(() => null)) as { data?: ImportReport; error?: { message?: string } } | null) : null;
    if (!response || !response.ok || !payload?.data) return { ok: false, message: payload?.error?.message || "" };
    return { ok: true, data: payload.data };
  };

  const runPreview = async () => {
    setBusy(true);
    setPreview(null);
    setPreviewError("");
    const result = await send(true);
    setBusy(false);
    if (result.ok === false) setPreviewError(result.message || t(`${IMPORT_NS}.text_preview_failed`, "The file could not be validated. Check it and try again."));
    else setPreview(result.data);
    setStep(3);
  };

  const commit = async () => {
    if (!preview || preview.accepted === 0) return;
    setBusy(true);
    const result = await send(false);
    setBusy(false);
    if (result.ok === false) {
      showToast(t(`${IMPORT_NS}.text_import_failed_title`, "Import failed"), result.message || t(`${IMPORT_NS}.text_import_failed`, "Nothing was imported. Check the file and try again."), "error");
      return;
    }
    const data = result.data;
    const acceptedRows = new Set(data.details.filter((detail) => detail.outcome === "created").map((detail) => detail.row));
    ingestMappedData(importType, records.filter((_, index) => acceptedRows.has(index + 1)), fileName);
    setImportResult(data);
    showToast(
      t(`${IMPORT_NS}.text_import_done_title`, "Import finished"),
      t(`${IMPORT_NS}.text_import_done`, "{accepted} imported, {rejected} rejected.", { accepted: data.accepted, rejected: data.rejected }),
      data.rejected > 0 ? "warning" : "success",
    );
    setStep(4);
  };

  const resetAndClose = () => {
    if (busy) return;
    setStep(1);
    setFile(EMPTY_FILE);
    setFileName("");
    setMappings(autoMapColumns(fields, []));
    setPreview(null);
    setPreviewError("");
    setImportResult(null);
    idempotencyKey.current = null;
    onClose();
  };

  return {
    step, setStep, importType, chooseType, fileName, file, mappings, mapField, fields, fieldLabel, missing, records, mappedFields,
    preview, previewError, importResult, busy, downloadTemplate, readFile, runPreview, commit, resetAndClose,
  };
}

export type DataImportState = ReturnType<typeof useDataImport>;
