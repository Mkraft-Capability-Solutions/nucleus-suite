"use client";

import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Database, FileSpreadsheet, ShieldCheck } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, KitDialog, WizardRail, type FootStatusValue } from "@/components/ui/dialog-kit";
import { useTranslation } from "@/context/I18nContext";
import { useHRMS } from "@/context/HRMSContext";
import { downloadCSVTemplate } from "@/utils/exportUtils";
import { parseCsv, type ParsedCsv } from "@/utils/csv";
import { IMPORT_FIELDS, autoMapColumns, mapRecords, missingRequired } from "@/lib/bulk-import-fields";
import type { Translate } from "./workspaceHttp";
import { MAX_CSV_BYTES, MAX_IMPORT_ROWS, WIZARD_STEPS, checkCsvFile, formatBytes, railState, type BulkImportResult, type WizardStep } from "./bulk-onboarding/bulk-onboarding";
import { BulkOnboardingSummary } from "./bulk-onboarding/BulkOnboardingSummary";
import { DoneStep, MapStep, NS, UploadStep, ValidateStep, type AttachedFile } from "./bulk-onboarding/BulkOnboardingSteps";

const FIELD_NS = "components.Workspace.ImportFields";
const FIELDS = IMPORT_FIELDS.employee;
const EMPTY_FILE: ParsedCsv = { headers: [], rows: [] };
const STEP_LABEL: Record<WizardStep, [string, string]> = {
  upload: ["text_upload_file", "Upload File"], map: ["text_map_fields", "Map Fields"], validate: ["text_validate_rows", "Validate Rows"], done: ["text_batch_ingest", "Batch Ingest"],
};
type Toast = (title: string, message: string, tone: string) => void;

/**
 * Employee bulk onboarding wizard: a real CSV is parsed, its columns mapped to the employee fields, validated by the
 * server (POST /api/v1/bulk-import dryRun), then imported with one Idempotency-Key per batch (reused on retry).
 */
export default function BulkOnboardingModal({ isOpen, onClose, onIngest }: { isOpen: boolean; onClose: () => void; onIngest?: (records: Array<Record<string, string>>) => void }) {
  const { t: rawT, locale } = useTranslation();
  const t = rawT as Translate;
  const { showToast } = (useHRMS() ?? {}) as { showToast?: Toast };
  const toast: Toast = (title, message, tone) => showToast?.(title, message, tone);
  const [step, setStep] = useState<WizardStep>("upload");
  const [batchResult, setBatchResult] = useState<BulkImportResult | null>(null);
  const [attached, setAttached] = useState<AttachedFile | null>(null);
  const [file, setFile] = useState<ParsedCsv>(EMPTY_FILE);
  const [mappings, setMappings] = useState<Record<string, string>>(() => autoMapColumns(FIELDS, []));
  const [preview, setPreview] = useState<BulkImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const idempotencyKey = useRef<string | null>(null);

  const fieldLabel = (key: string) => t(`${FIELD_NS}.field_${key}`, key);
  const missing = missingRequired(FIELDS, mappings);
  const records = mapRecords(file.rows, mappings);
  const tooMany = file.rows.length > MAX_IMPORT_ROWS;

  const handleDownloadTemplate = () => {
    downloadCSVTemplate(t(`${NS}.template_file_name`, "employee_onboarding_template.csv"), FIELDS.map((field) => field.key));
    toast(t(`${NS}.toast_template_title`, "Template downloaded"), t(`${NS}.toast_template_body`, "{count} columns, headers only.", { count: FIELDS.length }), "success");
  };

  const handleFile = (selected: File) => {
    const problem = checkCsvFile(selected);
    if (problem) {
      const body = problem === "size"
        ? t(`${NS}.toast_too_large`, "The file is larger than {size}.", { size: formatBytes(MAX_CSV_BYTES, locale) })
        : problem === "type" ? t(`${NS}.toast_not_csv`, "Choose a .csv file; save a spreadsheet as CSV first.") : t(`${NS}.toast_invalid_body`, "The CSV needs a header row and at least one data row.");
      toast(t(`${NS}.toast_invalid_title`, "File not read"), body, "warning");
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => toast(t(`${NS}.toast_invalid_title`, "File not read"), t(`${NS}.toast_unreadable`, "The file could not be read."), "error");
    reader.onload = (evt) => {
      const text = evt.target?.result;
      if (typeof text !== "string") return;
      const parsed = parseCsv(text);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        toast(t(`${NS}.toast_invalid_title`, "File not read"), t(`${NS}.toast_invalid_body`, "The CSV needs a header row and at least one data row."), "warning");
        return;
      }
      setAttached({ name: selected.name, size: selected.size });
      setFile(parsed);
      setMappings(autoMapColumns(FIELDS, parsed.headers));
      setPreview(null);
      setFailure("");
      idempotencyKey.current = null;
      toast(t(`${NS}.toast_parsed_title`, "File attached"), t(`${NS}.toast_parsed_body`, "{rows} rows and {columns} columns read from {file}.", { rows: parsed.rows.length, columns: parsed.headers.length, file: selected.name }), "info");
    };
    reader.readAsText(selected);
  };

  const send = async (dryRun: boolean): Promise<{ ok: true; data: BulkImportResult } | { ok: false; message: string }> => {
    if (!dryRun && !idempotencyKey.current) idempotencyKey.current = crypto.randomUUID();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (!dryRun && idempotencyKey.current) headers["Idempotency-Key"] = idempotencyKey.current;
    const response = await fetch("/api/v1/bulk-import", { method: "POST", headers, body: JSON.stringify({ importType: "employee", records, fileName: attached?.name ?? "", dryRun }) }).catch(() => null);
    const payload = response ? ((await response.json().catch(() => null)) as { data?: BulkImportResult; error?: { message?: string } } | null) : null;
    if (!response || !response.ok || !payload?.data) return { ok: false, message: payload?.error?.message || "" };
    return { ok: true, data: payload.data };
  };

  const handleValidate = async () => {
    setBusy(true); setFailure(""); setPreview(null);
    const result = await send(true);
    setBusy(false);
    if (result.ok === false) setFailure(result.message || t(`${NS}.text_preview_failed`, "The file could not be validated. Check it and try again."));
    else setPreview(result.data);
    setStep("validate");
  };

  const handleCommitBatch = async () => {
    setBusy(true);
    const result = await send(false);
    setBusy(false);
    if (result.ok === false) {
      toast(t(`${NS}.text_import_failed_title`, "Onboarding failed"), result.message || t(`${NS}.text_import_failed`, "No employee was created. Check the file and try again."), "error");
      return;
    }
    const data = result.data;
    const createdRows = new Set(data.details.filter((d) => d.outcome === "created").map((d) => d.row));
    onIngest?.(records.filter((_, index) => createdRows.has(index + 1)));
    setBatchResult(data);
    setStep("done");
    toast(t(`${NS}.text_import_done_title`, "Onboarding finished"), t(`${NS}.text_import_done`, "{accepted} employees created, {rejected} rows rejected.", { accepted: data.accepted, rejected: data.rejected }), data.rejected > 0 ? "warning" : "success");
  };

  const resetAndClose = () => {
    if (busy) return;
    setStep("upload"); setFile(EMPTY_FILE); setAttached(null); setMappings(autoMapColumns(FIELDS, [])); setPreview(null); setBatchResult(null); setFailure("");
    idempotencyKey.current = null;
    onClose();
  };

  const status = ((): FootStatusValue => {
    if (busy) return { tone: "loading", text: step === "map" ? t(`${NS}.text_validating`, "Validating the batch with the server…") : t(`${NS}.text_ingesting`, "Creating employee records…") };
    if (step === "upload") return file.rows.length === 0 ? { tone: "idle", text: t(`${NS}.text_foot_upload`, "Attach the employee CSV to map its columns.") } : tooMany
      ? { tone: "block", text: t(`${NS}.text_too_many_rows`, "Import at most {max} rows at a time; split the file.", { max: MAX_IMPORT_ROWS }) }
      : { tone: "ready", text: t(`${NS}.text_foot_upload_ready`, "{count, plural, one {# row is} other {# rows are}} ready to map.", { count: file.rows.length }) };
    if (step === "map") return missing.length > 0 ? { tone: "block", text: t(`${NS}.text_map_required`, "Map every required field: {fields}", { fields: missing.map(fieldLabel).join(", ") }) }
      : { tone: "ready", text: t(`${NS}.text_foot_map_ready`, "Validates every row with the server; nothing is saved yet.") };
    if (step === "validate") return failure ? { tone: "failed", text: failure } : !preview || preview.accepted === 0
      ? { tone: "block", text: t(`${NS}.text_foot_none_valid`, "No row is valid yet; go back, fix the file or the mapping.") }
      : { tone: preview.rejected > 0 ? "warn" : "ready", text: t(`${NS}.text_foot_ingest`, "Creates {count, plural, one {# employee} other {# employees}}; rejected rows are skipped.", { count: preview.accepted }) };
    return { tone: "ready", text: t(`${NS}.text_import_done`, "{accepted} employees created, {rejected} rows rejected.", { accepted: batchResult?.accepted ?? 0, rejected: batchResult?.rejected ?? 0 }) };
  })();

  const back = (to: WizardStep) => <DialogButton icon={ArrowLeft} onClick={() => setStep(to)} disabled={busy}>{t(`${NS}.text_back`, "Back")}</DialogButton>;
  const actions = step === "upload" ? (
    <>
      <DialogButton onClick={resetAndClose}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
      <DialogButton variant="primary" icon={ArrowRight} disabled={file.rows.length === 0 || tooMany} onClick={() => setStep("map")}>{t(`${NS}.text_next_map_fields`, "Next: Map Fields")}</DialogButton>
    </>
  ) : step === "map" ? (
    <>{back("upload")}<DialogButton variant="primary" icon={ShieldCheck} busy={busy} disabled={missing.length > 0} onClick={() => void handleValidate()}>{t(`${NS}.text_validate_batch`, "Validate Batch")}</DialogButton></>
  ) : step === "validate" ? (
    <>{back("map")}<DialogButton variant="primary" intent="success" icon={Database} busy={busy} disabled={!preview || preview.accepted === 0} onClick={() => void handleCommitBatch()}>{t(`${NS}.text_ingest_batch_employees`, "Ingest Batch Employees")}</DialogButton></>
  ) : (
    <DialogButton variant="primary" onClick={resetAndClose}>{t(`${NS}.text_close_view_directory`, "Close & View Directory")}</DialogButton>
  );

  const summary = step === "done" ? undefined : (
    <BulkOnboardingSummary t={t} locale={locale} file={attached} rows={file.rows.length} columns={file.headers.length} fields={FIELDS} mappings={mappings} missing={missing} preview={preview} fieldLabel={fieldLabel} />
  );

  return (
    <KitDialog archetype="wizard" open={isOpen} onClose={resetAndClose} labelledBy="bulk-onboarding-title" busy={busy}>
      <DialogFrame as="div" titleId="bulk-onboarding-title" icon={FileSpreadsheet} hue={1} onClose={resetAndClose} closeLabel={t(`${NS}.text_close`, "Close")} closeDisabled={busy}
        title={t(`${NS}.text_bulk_employee_onboarding_file_import`, "Bulk Employee Onboarding & File Import")}
        subtitle={t(`${NS}.text_upload_excelcsv_file_to_batch_create_emp`, "Upload Excel/CSV file to batch create employee master records")}
        progress={<WizardRail label={t(`${NS}.text_steps`, "Steps")} steps={WIZARD_STEPS.map((id) => ({ id, label: t(`${NS}.${STEP_LABEL[id][0]}`, STEP_LABEL[id][1]), state: railState(id, step) }))}
          onStep={step === "done" || busy ? undefined : (id) => setStep(id as WizardStep)}
          stepLabel={(index, item) => t(`${NS}.text_step_of`, "Step {n} of {total}: {label}", { n: index + 1, total: WIZARD_STEPS.length, label: item.label })} />}
        status={status} actions={actions}>
        <DialogBody aside={summary} asideLabel={t(`${NS}.text_summary`, "Import summary")}>
          {step === "upload" && <UploadStep t={t} locale={locale} file={attached} parsed={file} fieldCount={FIELDS.length} onFile={handleFile} onTemplate={handleDownloadTemplate} />}
          {step === "map" && <MapStep t={t} fields={FIELDS} headers={file.headers} mappings={mappings} fieldLabel={fieldLabel} onMap={(key, header) => { setMappings((prev) => ({ ...prev, [key]: header })); setPreview(null); idempotencyKey.current = null; }} />}
          {step === "validate" && <ValidateStep t={t} fields={FIELDS} records={records} preview={preview} failure={failure} fieldLabel={fieldLabel} fileName={attached?.name ?? ""} />}
          {step === "done" && <DoneStep t={t} result={batchResult} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
