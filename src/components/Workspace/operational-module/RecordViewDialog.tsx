"use client";

import { useId } from "react";
import { Edit2, FileText, ScrollText } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, DialogSection, FactList, KitDialog, Pill, type Fact } from "@/components/ui/dialog-kit";
import { NS, recordPdfUrl, recordValue, type LookupKind, type LookupState, type ModuleRecord, type OperationalModule, type ResolvedField, type Translate } from "./data";
import styles from "../OperationalModuleView.module.css";

type Props = {
  module: OperationalModule;
  record: ModuleRecord;
  fields: ResolvedField[];
  lookups: Partial<Record<LookupKind, LookupState>>;
  canWrite: boolean;
  formatDate: (iso: string | null) => string;
  t: Translate;
  onClose: () => void;
  onEdit: () => void;
};

const isStatus = (field: ResolvedField) => field.key.toLowerCase().includes("status");

/** Read-only view of every field of one record, as stored by the server: the kit "review" side panel. */
export default function RecordViewDialog({ module, record, fields, lookups, canWrite, formatDate, t, onClose, onEdit }: Props) {
  const titleId = useId();
  const pdf = recordPdfUrl(record);
  const statusField = fields.find(isStatus);
  const statusValue = statusField ? recordValue(record, statusField.label, module, lookups) : null;
  const facts: Fact[] = fields.map((field) => ({ id: field.key, label: field.label, value: recordValue(record, field.label, module, lookups) }));
  const meta: Fact[] = [
    { id: "created", label: t(`${NS}.text_created_at`, "Created"), value: formatDate(record.createdAt) },
    { id: "record-id", label: t(`${NS}.text_record_id`, "Record ID"), value: <code className={styles.recordId}>{record.id}</code>, tone: "muted" },
  ];
  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy={titleId}>
      <DialogFrame
        as="div"
        titleId={titleId}
        title={module.title}
        subtitle={t(`${NS}.text_record_details`, "Record details")}
        icon={ScrollText}
        headerExtra={statusValue ? <Pill tone="info">{statusValue}</Pill> : undefined}
        onClose={onClose}
        closeLabel={t(`${NS}.aria-label_close`, "Close")}
        status={{ tone: "idle", text: canWrite ? t(`${NS}.text_view_foot_edit`, "Edit opens this record in the form; the server keeps an audit record of every change.") : t(`${NS}.text_view_foot_readonly`, "This register is read-only here; it changes in its own screen.") }}
        actions={(
          <>
            <DialogButton onClick={onClose}>{t(`${NS}.text_close`, "Close")}</DialogButton>
            {pdf && (
              <a className={`${styles.secondaryButton} ${styles.pdfLink}`} href={pdf} target="_blank" rel="noopener noreferrer">
                <FileText size={14} aria-hidden /> {t(`${NS}.text_open_pdf`, "Open PDF")}
              </a>
            )}
            {/* Read-only registers are changed in their own screen: no dead Edit button. */}
            {canWrite && <DialogButton variant="primary" icon={Edit2} onClick={onEdit}>{t(`${NS}.text_edit_this_record`, "Edit this record")}</DialogButton>}
          </>
        )}
      >
        <DialogBody>
          <DialogSection id={`${titleId}-fields`} icon={ScrollText} title={t(`${NS}.text_record_details`, "Record details")}>
            <FactList items={facts} />
          </DialogSection>
          <DialogSection id={`${titleId}-meta`} icon={FileText} tone="neutral" title={t(`${NS}.text_record_meta`, "Record")}>
            <FactList items={meta} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
