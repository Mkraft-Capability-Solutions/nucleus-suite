"use client";

import { Paperclip, Trash2 } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import type { LinePolicyResult as LinePreview } from "@/lib/travel-expense/policy";
import type { DeskContextView } from "@/lib/travel-expense/views";
import { formatMoney } from "./payroll-client";
import { usePayrollT } from "./PayrollParts";
import { claimCategoryLabel, TE } from "./travel-expense-labels";
import styles from "../PayrollView.module.css";
import desk from "./TravelExpense.module.css";

export type ClaimLine = {
  key: string; expenseDate: string; category: string; amount: string; description: string; billNumber: string; vendor: string; vendorGstin: string;
  receiptDocumentId: string; receiptName: string; uploading: boolean; justification: string;
};

/** One expense line: date, category, amount, description, bill and vendor details, justification and receipt. */
export function ClaimLineCard({ line, index, count, preview, errors, currency, context, pending, update, attach, remove }: {
  line: ClaimLine; index: number; count: number; preview: LinePreview | null; errors: Record<string, string>; currency: string; context: DeskContextView; pending: boolean;
  update: (key: string, patch: Partial<ClaimLine>) => void; attach: (line: ClaimLine, file: File | undefined) => void; remove: (key: string) => void;
}) {
  const { t, locale } = usePayrollT();
  const err = (field: string) => errors[`${line.key}.${field}`];
  return (
    <fieldset className={`${desk.lineCard} ${preview?.overLimit ? desk.lineFlag : ""}`}>
                  <legend className={desk.lineHead}>
                    <span className={styles.strongText}>{t(`${TE}.text_line_n`, "Line {n}", { n: index + 1 })}</span>
                  </legend>
                  <div className={styles.grid3}>
                    <FilledField id={`line-${line.key}-date`} type="date" required label={t(`${TE}.text_expense_date`, "Date")} value={line.expenseDate} onChange={(event) => update(line.key, { expenseDate: event.target.value })} error={err("expenseDate")} disabled={pending} />
                    <FilledField as="select" id={`line-${line.key}-category`} required label={t(`${TE}.text_category`, "Category")} value={line.category} onChange={(event) => update(line.key, { category: event.target.value })} error={err("category")} disabled={pending}
                      hint={preview?.limitMinor !== null && preview?.limitMinor !== undefined ? t(`${TE}.text_limit_hint`, "Policy limit {amount}", { amount: formatMoney(preview.limitMinor, currency, locale) }) : undefined}>
                      {context.categories.map((category) => <option key={category} value={category}>{claimCategoryLabel(t, category)}</option>)}
                    </FilledField>
                    <FilledField id={`line-${line.key}-amount`} inputMode="decimal" required label={t(`${TE}.text_amount`, "Amount ({currency})", { currency })} value={line.amount} onChange={(event) => update(line.key, { amount: event.target.value })} error={err("amountMinor")} disabled={pending || !currency} />
                  </div>
                  <FilledField id={`line-${line.key}-description`} required maxLength={500} label={t(`${TE}.text_line_description`, "Description")} value={line.description} onChange={(event) => update(line.key, { description: event.target.value })} error={err("description")} disabled={pending} />
                  <div className={styles.grid3}>
                    <FilledField id={`line-${line.key}-bill`} maxLength={60} label={t(`${TE}.text_bill_optional`, "Bill number (optional)")} value={line.billNumber} onChange={(event) => update(line.key, { billNumber: event.target.value })} error={err("billNumber")} disabled={pending} />
                    <FilledField id={`line-${line.key}-vendor`} maxLength={120} label={t(`${TE}.text_vendor_optional`, "Vendor (optional)")} value={line.vendor} onChange={(event) => update(line.key, { vendor: event.target.value })} error={err("vendor")} disabled={pending} />
                    <FilledField id={`line-${line.key}-gstin`} maxLength={15} label={t(`${TE}.text_gstin_optional`, "Vendor GSTIN (optional)")} value={line.vendorGstin} onChange={(event) => update(line.key, { vendorGstin: event.target.value })} error={err("vendorGstin")} disabled={pending} />
                  </div>
                  {preview?.overLimit && (
                    <FilledField as="textarea" id={`line-${line.key}-justification`} rows={2} maxLength={500} required={context.policy.limitEnforcement !== "block"} label={t(`${TE}.text_justification`, "Why should this be paid above the limit?")} value={line.justification}
                      onChange={(event) => update(line.key, { justification: event.target.value })} error={err("justification")} disabled={pending} />
                  )}
                  <div className={desk.receiptRow}>
                    <label className={styles.checkLabel} htmlFor={`line-${line.key}-receipt`}>
                      <Paperclip size={15} aria-hidden="true" />
                      {preview?.receiptRequired === false ? t(`${TE}.text_receipt_optional`, "Receipt (optional)") : t(`${TE}.text_receipt_required`, "Receipt (required)")}
                    </label>
                    <input id={`line-${line.key}-receipt`} type="file" className={desk.fileInput} accept={context.receipts.mimeTypes.join(",")} disabled={pending || line.uploading}
                      aria-describedby={err("receipt") ? `line-${line.key}-receipt-error` : undefined} onChange={(event) => void attach(line, event.target.files?.[0])} />
                    {line.uploading && <span className={styles.micro} role="status">{t(`${TE}.text_uploading`, "Uploading…")}</span>}
                    {!line.uploading && line.receiptName && <span className={`${styles.badge} ${styles.badgeSuccess}`}>{line.receiptName}</span>}
                  </div>
                  {err("receipt") && <p id={`line-${line.key}-receipt-error`} className={styles.fieldError} role="alert">{err("receipt")}</p>}
                  {err("policy") && <p className={styles.fieldError} role="alert">{err("policy")}</p>}
                  {count > 1 && (
                    <div className={desk.dialogActions}>
                      <button data-intent="danger" type="button" className={`${styles.btnSecondary} ${styles.btnSmall}`} onClick={() => remove(line.key)} disabled={pending}>
                        <Trash2 size={13} aria-hidden="true" />{t(`${TE}.text_remove_line`, "Remove line")}
                      </button>
                    </div>
                  )}
                </fieldset>
  );
}
