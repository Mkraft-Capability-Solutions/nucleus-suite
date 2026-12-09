"use client";

import { ArrowLeft, ArrowRight, Database, FileSpreadsheet, ShieldCheck } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, KitDialog, WizardRail, type FootStatusValue, type RailStep } from "@/components/ui/dialog-kit";
import { useT } from "@/hooks/useT";
import { ImportAside, MapStep, ResultStep, ReviewStep, UploadStep } from "./DataImportSteps";
import { IMPORT_NS as NS, useDataImport, type DataImportState, type ImportStep } from "./useDataImport";

const STEPS: readonly ImportStep[] = [1, 2, 3, 4];
const STEP_LABEL: Record<ImportStep, [string, string]> = {
  1: ["step_upload", "Choose and upload"],
  2: ["step_map", "Map fields"],
  3: ["step_review", "Validate and review"],
  4: ["step_result", "Result"],
};

/**
 * Bulk data import wizard for every type POST /api/v1/bulk-import accepts: choose the type and upload a CSV
 * (parsed in the browser), map its columns to the type's fields, validate on the server (dry run) and review,
 * then import. A live summary of the file, the mapping and the server's verdict stays beside every step.
 */
export default function DataImportModal({ isOpen, onClose, initialPreset }: { isOpen: boolean; onClose: () => void; initialPreset?: string }) {
  const s = useDataImport(isOpen, initialPreset, onClose);
  const { t } = useT();
  const railState = (n: ImportStep): RailStep["state"] => {
    if (n === s.step) return n === 4 ? "done" : "current";
    if (n < s.step) return n === 3 && s.previewError ? "error" : "done";
    return "todo";
  };
  const steps: RailStep[] = STEPS.map((n) => ({ id: String(n), label: t(`${NS}.${STEP_LABEL[n][0]}`, STEP_LABEL[n][1]), state: railState(n) }));
  const goTo = (id: string) => {
    const target = Number(id) as ImportStep;
    if (s.busy || s.step === 4 || target >= s.step) return;
    s.setStep(target);
  };

  return (
    <KitDialog archetype="wizard" open={isOpen} onClose={s.resetAndClose} labelledBy="data-import-title" busy={s.busy}>
      {isOpen && (
        <DialogFrame as="div" titleId="data-import-title" icon={FileSpreadsheet} hue={2}
          title={t(`${NS}.text_title`, "Import data")}
          subtitle={t(`${NS}.text_subtitle`, "Upload a CSV, map its columns to the fields of the chosen record type, validate and import.")}
          onClose={s.resetAndClose} closeLabel={t(`${NS}.text_close`, "Close")} closeDisabled={s.busy}
          progress={<WizardRail steps={steps} label={t(`${NS}.text_steps`, "Import steps")} onStep={goTo}
            stepLabel={(index, step) => t(`${NS}.text_step_of`, "Step {n} of {total}: {label}", { n: index + 1, total: STEPS.length, label: step.label })} />}
          status={footStatus(s, t)}
          actions={<Actions s={s} />}>
          <DialogBody aside={<ImportAside s={s} />} asideLabel={t(`${NS}.text_summary_eyebrow`, "Import summary")}>
            {s.step === 1 && <UploadStep s={s} />}
            {s.step === 2 && <MapStep s={s} />}
            {s.step === 3 && <ReviewStep s={s} onRetry={() => void s.runPreview()} />}
            {s.step === 4 && <ResultStep s={s} />}
          </DialogBody>
        </DialogFrame>
      )}
    </KitDialog>
  );
}

type T = ReturnType<typeof useT>["t"];

function footStatus(s: DataImportState, t: T): FootStatusValue {
  if (s.busy) return { tone: "loading", text: s.step === 2 ? t(`${NS}.text_validating`, "Checking the file on the server…") : t(`${NS}.text_importing`, "Importing the valid rows…") };
  if (s.step === 1) {
    return s.file.rows.length > 0
      ? { tone: "ready", text: t(`${NS}.text_foot_upload_ready`, "{rows, plural, one {# row} other {# rows}} read. Next, match the file's columns to the fields.", { rows: s.file.rows.length }) }
      : { tone: "idle", text: t(`${NS}.text_foot_upload`, "Choose what you are importing and attach a CSV file to continue.") };
  }
  if (s.step === 2) {
    return s.missing.length > 0
      ? { tone: "block", text: t(`${NS}.text_map_required`, "Map every required field: {fields}", { fields: s.missing.map(s.fieldLabel).join(", ") }) }
      : { tone: "ready", text: t(`${NS}.text_foot_map_ready`, "Validating checks every row on the server. Nothing is saved yet.") };
  }
  if (s.step === 3) {
    if (s.previewError) return { tone: "failed", text: s.previewError };
    if (!s.preview || s.preview.accepted === 0) return { tone: "block", text: t(`${NS}.text_foot_none_valid`, "No row passed validation. Fix the file and upload it again.") };
    return { tone: "ready", icon: ShieldCheck, text: t(`${NS}.text_foot_review_ready`, "Importing creates {count, plural, one {# record} other {# records}}; rejected rows are skipped.", { count: s.preview.accepted }) };
  }
  return { tone: "ready", text: t(`${NS}.text_foot_done`, "The import is recorded. Close this window to continue.") };
}

function Actions({ s }: { s: DataImportState }) {
  const { t } = useT();
  if (s.step === 4) return <DialogButton variant="primary" onClick={s.resetAndClose}>{t(`${NS}.text_done`, "Done")}</DialogButton>;
  const back = s.step === 1
    ? <DialogButton onClick={s.resetAndClose} disabled={s.busy}>{t(`${NS}.DataImportModal_text_36`, "Cancel")}</DialogButton>
    : <DialogButton icon={ArrowLeft} onClick={() => s.setStep((s.step - 1) as ImportStep)} disabled={s.busy}>{t(`${NS}.text_back`, "Back")}</DialogButton>;
  const next = s.step === 1
    ? <DialogButton variant="primary" onClick={() => s.setStep(2)} disabled={s.file.rows.length === 0}>{t(`${NS}.text_next_map`, "Next: map fields")}<ArrowRight size={16} aria-hidden="true" /></DialogButton>
    : s.step === 2
      ? <DialogButton variant="primary" busy={s.busy} disabled={s.missing.length > 0} onClick={() => void s.runPreview()}>{t(`${NS}.text_next_validate`, "Validate file")}<ArrowRight size={16} aria-hidden="true" /></DialogButton>
      : <DialogButton variant="primary" intent="success" icon={Database} busy={s.busy} disabled={!s.preview || s.preview.accepted === 0} onClick={() => void s.commit()}>
        {t(`${NS}.text_import_count`, "Import {count, plural, one {# record} other {# records}}", { count: s.preview?.accepted ?? 0 })}
      </DialogButton>;
  return <>{back}{next}</>;
}
