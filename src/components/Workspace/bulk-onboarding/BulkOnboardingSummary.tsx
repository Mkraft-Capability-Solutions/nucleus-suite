"use client";

import { FileSpreadsheet } from "lucide-react";
import { CheckList, EmptyState, Eyebrow, FactList, Meter, SummaryHeadline, type CheckItem } from "@/components/ui/dialog-kit";
import type { ImportField } from "@/lib/bulk-import-fields";
import type { Translate } from "../workspaceHttp";
import { MAX_IMPORT_ROWS, formatBytes, type BulkImportResult } from "./bulk-onboarding";
import type { AttachedFile } from "./BulkOnboardingSteps";
import { NS } from "./BulkOnboardingSteps";

/** What the batch will do: the file, how much of the employee record is mapped, and the server's dry-run verdict. */
export function BulkOnboardingSummary({ t, locale, file, rows, columns, fields, mappings, missing, preview, fieldLabel }: {
  t: Translate; locale: string | undefined; file: AttachedFile | null; rows: number; columns: number; fields: readonly ImportField[];
  mappings: Record<string, string>; missing: readonly string[]; preview: BulkImportResult | null; fieldLabel: (key: string) => string;
}) {
  if (!file) {
    return (
      <EmptyState icon={FileSpreadsheet} tone="info" title={t(`${NS}.text_summary_empty`, "Attach a file to begin")}
        body={t(`${NS}.text_upload_excelcsv_file_to_batch_create_emp`, "Upload Excel/CSV file to batch create employee master records")} />
    );
  }
  const required = fields.filter((field) => field.required);
  const mappedRequired = required.filter((field) => mappings[field.key]).length;
  const mappedAll = fields.filter((field) => mappings[field.key]).length;
  const checks: CheckItem[] = [];
  if (rows > MAX_IMPORT_ROWS) checks.push({ id: "rows", severity: "block", text: t(`${NS}.text_too_many_rows`, "Import at most {max} rows at a time; split the file.", { max: MAX_IMPORT_ROWS }) });
  if (missing.length > 0) checks.push({ id: "missing", severity: "block", text: t(`${NS}.text_map_required`, "Map every required field: {fields}", { fields: missing.map(fieldLabel).join(", ") }) });
  if (preview && preview.rejected > 0) checks.push({ id: "rejected", severity: "warn", text: t(`${NS}.text_rejected_skip`, "{count, plural, one {# rejected row is} other {# rejected rows are}} skipped; fix and upload them again.", { count: preview.rejected }) });
  checks.push({ id: "dry", severity: "info", text: t(`${NS}.text_nothing_saved`, "Nothing is saved until you ingest the batch.") });

  return (
    <>
      <SummaryHeadline eyebrow={t(`${NS}.text_summary_rows`, "Employees in this file")} value={new Intl.NumberFormat(locale || undefined).format(rows)}
        caption={t(`${NS}.text_file_meta`, "{size} · {rows, plural, one {# row} other {# rows}} · {columns, plural, one {# column} other {# columns}}", { size: formatBytes(file.size, locale), rows, columns })} />
      <FactList items={[
        { id: "file", label: t(`${NS}.text_file`, "File"), value: <span title={file.name}>{file.name}</span> },
        { id: "mapped", label: t(`${NS}.text_mapped_fields`, "Fields mapped"), value: t(`${NS}.text_of_total`, "{done} of {total}", { done: mappedAll, total: fields.length }) },
        ...(preview ? [
          { id: "valid", label: t(`${NS}.text_valid_rows`, "Ready to create"), value: String(preview.accepted), tone: "ok" as const },
          { id: "rejected", label: t(`${NS}.text_rejected_rows`, "Rejected"), value: String(preview.rejected), tone: preview.rejected > 0 ? "danger" as const : undefined },
        ] : []),
      ]} />
      <Eyebrow>{t(`${NS}.text_required_mapped`, "Required fields mapped")}</Eyebrow>
      <Meter value={required.length ? mappedRequired / required.length : 1} label={t(`${NS}.text_required_mapped`, "Required fields mapped")} tone={missing.length === 0 ? "ok" : "warn"}
        valueText={t(`${NS}.text_of_total`, "{done} of {total}", { done: mappedRequired, total: required.length })} />
      <CheckList items={checks} label={t(`${NS}.text_checks`, "Checks")} />
    </>
  );
}
