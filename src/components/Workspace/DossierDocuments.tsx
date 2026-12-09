"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { useState } from "react";
import { Download, Eye, FileText } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { useApiRead } from "@/lib/http/use-api-read";
import { fileUrl } from "@/modules/documents/data";
import { VAULT_NS } from "@/modules/documents/vault-i18n";
import styles from "./EmployeeDossierModal.module.css";
import PayslipDocumentView from "./payroll/PayslipDocumentView";
import { usePayslipViewer } from "./payroll/payslip-print";
import { usePayrollT } from "./payroll/PayrollParts";

/**
 * The person's real documents (People > Documents folder, GET /api/v1/employees/{id}/documents), shown in the
 * profile window with View and Download. Replaces a static list of statutory forms that was not the person's data.
 */
type FolderDocument = { id: string; documentId: string; title: string; category: string; fileName: string; expiryDate: string | null; createdAt: string; payslipId?: string | null; canOpen?: boolean };
type Folder = { documents: FolderDocument[] };

const NS = "components.Workspace.DossierDocuments";
const DAY_MS = 86_400_000;

export default function DossierDocuments({ employeeRef }: { employeeRef: string | null }) {
  const { t, locale } = useTranslation();
  const folder = useApiRead<Folder>(employeeRef ? `/api/v1/employees/${encodeURIComponent(employeeRef)}/documents` : null);
  // Read once per mount: expiry countdowns are by the day, so this need not tick.
  const [today] = useState(() => Date.now());
  // Payslips open in the same view as Payroll > Payslips (and print from it), not as a separate file.
  const viewer = usePayslipViewer();
  const payroll = usePayrollT();
  const [viewerError, setViewerError] = useState<string | null>(null);
  const openPayslip = async (payslipId: string, download: boolean) => {
    setViewerError(await viewer.open(payslipId, { download }));
  };
  const date = new Intl.DateTimeFormat(locale || undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  if (!employeeRef) return <p className={styles.emptyNote}>{t(NS, "not_saved", "This person is not saved in the records yet, so there is no document folder.")}</p>;
  if (folder.state.status === "loading") return <p className={styles.emptyNote}>{t(NS, "loading", "Loading documents…")}</p>;
  if (folder.state.status === "error") {
    return (
      <div className={styles.emptyNote}>
        <span>{t(NS, folder.state.forbidden ? "forbidden" : "error", folder.state.forbidden ? "Your role cannot see this person's documents." : "The documents could not be loaded.")}</span>
        {!folder.state.forbidden && <button type="button" className={styles.btnPrint} onClick={folder.reload}>{t(NS, "retry", "Try again")}</button>}
      </div>
    );
  }
  const documents = folder.state.data.documents ?? [];
  if (documents.length === 0) return <p className={styles.emptyNote}>{t(NS, "empty", "No documents are filed for this person yet.")}</p>;

  return (
    <>
    {viewerError && <p className={styles.emptyNote} role="alert">{viewerError}</p>}
    {viewer.document && <PayslipDocumentView document={viewer.document} t={payroll.t} locale={payroll.locale} onClose={viewer.close} autoPrint={viewer.autoPrint} />}
    <PagedRows rows={documents}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>{t(NS, "col_document", "Document")}</th>
            <th>{t(NS, "col_type", "Type")}</th>
            <th>{t(NS, "col_expiry", "Expiry")}</th>
            <th>{t(NS, "col_action", "Action")}</th>
          </tr>
        </thead>
        <tbody>
          {pageRows.map((doc) => {
            const days = doc.expiryDate ? Math.ceil((Date.parse(`${doc.expiryDate.slice(0, 10)}T00:00:00Z`) - today) / DAY_MS) : null;
            const tone = days === null ? "" : days < 0 || days <= 15 ? styles.statusCritical : days <= 30 ? styles.statusWarn : styles.statusActive;
            return (
              <tr key={doc.id}>
                <td><span className={styles.docTitle}><FileText size={15} aria-hidden="true" /><strong title={doc.fileName}>{doc.title}</strong></span></td>
                <td>{doc.category}</td>
                <td>
                  {doc.expiryDate
                    ? <span className={tone}>{days !== null && days < 0 ? t(NS, "expired", { date: date.format(new Date(doc.expiryDate)) }) : date.format(new Date(doc.expiryDate))}</span>
                    : t(NS, "no_expiry", "No expiry")}
                </td>
                <td>
                  <span className={styles.docActions}>
                    {doc.payslipId ? (
                      <>
                        <button type="button" className={styles.btnPrint} onClick={() => openPayslip(doc.payslipId as string, false)}><Eye size={14} aria-hidden="true" />{t(NS, "view", "View")}</button>
                        <button type="button" className={styles.btnPrint} onClick={() => openPayslip(doc.payslipId as string, true)}><Download size={14} aria-hidden="true" />{t(NS, "download", "Download")}</button>
                      </>
                    ) : doc.canOpen === false ? (
                      // Nothing can be produced for this record (an upload whose file is gone, a payslip record with no payroll run).
                      <span>{t(VAULT_NS, "no_file")}</span>
                    ) : (
                      <>
                        <a className={styles.btnPrint} href={fileUrl(doc.documentId)} target="_blank" rel="noreferrer"><Eye size={14} aria-hidden="true" />{t(NS, "view", "View")}</a>
                        <a className={styles.btnPrint} href={fileUrl(doc.documentId, true)}><Download size={14} aria-hidden="true" />{t(NS, "download", "Download")}</a>
                      </>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>{pager}</>)}</PagedRows>
    </>
  );
}
