"use client";

import Image from "next/image";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import { amountInWords } from "@/lib/format/amount-in-words";
import { formatMoney, formatNumber, formatPeriod, type Translate } from "./payroll-client";
import { NS } from "./PayrollParts";
import type { PayslipDocument, PayslipDocumentLine } from "./payroll-types";
import styles from "./PayslipDocumentView.module.css";

type Props = {
  document: PayslipDocument;
  t: Translate;
  locale: string;
  onClose: () => void;
  /** Download: open the system print dialog ("Save as PDF") as soon as the popup is shown. */
  autoPrint?: boolean;
};

/** Attribute on <body> while the payslip prints, so print CSS hides the app behind the sheet. */
const PRINT_FLAG = "data-printing-payslip";

function periodRange(period: string, locale: string): string | null {
  if (!/^\d{4}-\d{2}$/.test(period)) return null;
  const [year, month] = period.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const last = new Date(Date.UTC(year, month, 0));
  const format = new Intl.DateTimeFormat(locale, { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
  return format.formatRange(first, last);
}

/** Two-letter monogram of the employer's name for the letterhead (legal suffixes ignored). */
function monogramOf(name: string): string {
  const words = name.replace(/\b(pvt|private|ltd|limited|llp|inc|co)\b\.?/gi, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.slice(0, 2).map((word) => word[0]!.toUpperCase()).join("");
}

/** Pay components store a rate as a fraction of their base (0.4 = 40 %); older rows may hold the percentage itself. */
function asPercent(value: number): number {
  const percent = Math.abs(value) <= 1 ? value * 100 : value;
  return Math.round(percent * 100) / 100;
}

function lineNote(line: PayslipDocumentLine, t: Translate, labelOf: (code: string) => string): string | null {
  switch (line.method) {
    case "percentage_of_component":
      return line.percentageValue !== null && line.percentageOf
        ? t(`${NS}.text_payslip_note_percentage`, "{percent}% of {base}", { percent: asPercent(line.percentageValue), base: labelOf(line.percentageOf) })
        : null;
    case "fixed_amount": return t(`${NS}.text_payslip_note_fixed`, "Fixed monthly component");
    case "formula": return t(`${NS}.text_payslip_note_formula`, "Calculated by formula");
    case "slab_table": return t(`${NS}.text_payslip_note_slab`, "Statutory slab");
    case "attendance_driven": return t(`${NS}.text_payslip_note_attendance`, "Based on attendance");
    case "rate_x_quantity": return t(`${NS}.text_payslip_note_rate`, "Rate × quantity");
    case null: return null;
    default: {
      const unknown: never = line.method;
      return unknown;
    }
  }
}

/**
 * The printable payslip, laid out per design/nucleus_payslip_ui_sample_E0001.html: toolbar (print / save as PDF),
 * brand header with period and references, employee strip, compensation band, earnings and deductions ledgers,
 * net take-home bar with the amount in words, and footer. Every value comes from GET /api/v1/payslips/:id/document;
 * what the system does not record reads "Not available".
 */
export default function PayslipDocumentView({ document: doc, t, locale, onClose, autoPrint = false }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // Rendered only on the client, after the user asks for a payslip, so the portal target always exists.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;
    if (!dialog.open) dialog.showModal();
    const clear = () => globalThis.document.body.removeAttribute(PRINT_FLAG);
    globalThis.addEventListener("afterprint", clear);
    // Let the popup paint first so the print preview shows the finished payslip.
    const frame = autoPrint ? requestAnimationFrame(() => { globalThis.document.body.setAttribute(PRINT_FLAG, ""); globalThis.print(); }) : 0;
    return () => { cancelAnimationFrame(frame); globalThis.removeEventListener("afterprint", clear); clear(); };
  }, [autoPrint]);

  const print = () => {
    globalThis.document.body.setAttribute(PRINT_FLAG, "");
    globalThis.print();
  };

  const money = (minor: number) => formatMoney(minor, doc.currency, locale);
  const notAvailable = t(`${NS}.text_not_available`, "Not available");
  const fileName = `Payslip_${doc.period}_${doc.employee.code}`;
  const periodLabel = formatPeriod(doc.period, locale) ?? doc.period;
  const labels = new Map([...doc.earnings, ...doc.deductions].map((line) => [line.code, line.label]));
  const labelOf = (code: string) => labels.get(code) ?? code;
  const words = amountInWords(doc.netMinor, doc.currency, locale);
  const currencySymbol = new Intl.NumberFormat(locale, { style: "currency", currency: doc.currency }).formatToParts(0).find((part) => part.type === "currency")?.value ?? doc.currency;
  const days = doc.paidDays === null
    ? notAvailable
    : doc.lopDays === null
      ? t(`${NS}.text_payslip_days_paid`, "{paid} days", { paid: formatNumber(doc.paidDays, locale, 1) })
      : t(`${NS}.text_payslip_days_lop`, "{paid} days / {lop} LOP", { paid: formatNumber(doc.paidDays, locale, 1), lop: formatNumber(doc.lopDays, locale, 1) });
  const regime = doc.taxRegime === "new_regime"
    ? t(`${NS}.text_payslip_regime_new`, "New tax regime (FY {year})", { year: doc.financialYear })
    : doc.taxRegime === "old_regime"
      ? t(`${NS}.text_payslip_regime_old`, "Old tax regime (FY {year})", { year: doc.financialYear })
      : t(`${NS}.text_payslip_regime_not_elected`, "Not elected (FY {year})", { year: doc.financialYear });
  const payment = doc.paymentMode === "bank_transfer" ? t(`${NS}.text_payslip_payment_bank`, "Direct bank transfer") : notAvailable;
  const generated = doc.generatedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(doc.generatedAt))
    : notAvailable;

  const meta: Array<{ label: string; value: string; subtle?: boolean }> = [
    { label: t(`${NS}.text_employee_name`, "Employee name"), value: doc.employee.name },
    { label: t(`${NS}.text_employee_code`, "Employee code"), value: doc.employee.code },
    { label: t(`${NS}.text_payslip_pay_period`, "Pay period"), value: periodRange(doc.period, locale) ?? periodLabel },
    { label: t(`${NS}.text_payslip_paid_days`, "Paid days / LOP"), value: days },
    { label: t(`${NS}.text_department`, "Department"), value: doc.employee.department ?? notAvailable, subtle: true },
    { label: t(`${NS}.text_designation`, "Designation"), value: doc.employee.designation ?? notAvailable, subtle: true },
    { label: t(`${NS}.text_payslip_tax_regime`, "Tax regime"), value: regime, subtle: true },
    { label: t(`${NS}.text_payslip_payment_mode`, "Payment mode"), value: payment, subtle: true },
  ];

  const ledger = (title: string, lines: PayslipDocumentLine[], totalLabel: string, totalMinor: number) => (
    <div>
      <div className={styles.ledgerTitle}>
        <span>{title}</span>
        <span>{t(`${NS}.text_payslip_amount_in`, "Amount ({symbol})", { symbol: currencySymbol })}</span>
      </div>
      {lines.length === 0 ? (
        <p className={styles.ledgerEmpty}>{t(`${NS}.text_payslip_no_lines`, "No lines recorded for this payslip.")}</p>
      ) : (
        <table className={styles.ledgerTable}>
          <tbody>
            {lines.map((line) => {
              const note = lineNote(line, t, labelOf);
              return (
                <tr key={line.code}>
                  <td>
                    <span className={styles.compName}>{line.label}</span>
                    {note && <span className={styles.compNote}>{note}</span>}
                  </td>
                  <td className={styles.compAmount}>{money(line.amountMinor)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className={styles.subtotal}>
        <span>{totalLabel}</span>
        <span>{money(totalMinor)}</span>
      </div>
    </div>
  );

  return createPortal(
    <dialog ref={dialogRef} className={styles.dialog} aria-labelledby="payslip-document-title"
      // Opened over another popup (the employee dossier): its close, Escape and clicks stay with this view, so closing
      // the payslip never closes the window underneath (React re-dispatches these events up the component tree).
      onClose={(event) => { event.stopPropagation(); onClose(); }}
      onCancel={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarMeta}>
          <span className={styles.statusDot} aria-hidden="true" />
          <div>
            <div className={styles.toolbarTitle}>{fileName}.pdf</div>
            <div className={styles.toolbarSub}>{t(`${NS}.text_payslip_print_hint`, "Ready to print or save · choose “Save as PDF” as the destination to download")}</div>
          </div>
        </div>
        <div className={styles.toolbarActions}>
          <button type="button" className={styles.btnPrint} onClick={print}>
            <Printer size={16} aria-hidden="true" />{t(`${NS}.text_payslip_print`, "Save as PDF / Print")}
          </button>
          <button type="button" className={styles.closeButton} onClick={() => dialogRef.current?.close()} aria-label={t(`${NS}.text_close`, "Close")}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={styles.scroller}>
      <article className={styles.sheet}>
        <div className={styles.watermark} aria-hidden="true">{t(`${NS}.text_payslip_watermark`, "NUCLEUS HRMS")}</div>
        <div className={styles.content}>
          <header className={styles.docHeader}>
            <div>
              {/* Company letterhead: the employer's registered name and its monogram; the product is named only in the footer. */}
              <div className={styles.brandLockup}>
                {doc.employer.logoUrl
                  // Loaded eagerly and unoptimised so the print snapshot always contains it.
                  ? <Image className={styles.logo} src={doc.employer.logoUrl} alt="" aria-hidden="true" width={44} height={44} priority unoptimized />
                  : <span className={styles.monogram} aria-hidden="true">{monogramOf(doc.employer.name)}</span>}
                <div className={styles.brandWordmark}>
                  <span className={styles.brandName}>{doc.employer.name || notAvailable}</span>
                  {doc.employer.location && <span className={styles.brandTagline}>{doc.employer.location}</span>}
                </div>
              </div>
            </div>
            <div className={styles.titleBlock}>
              <div id="payslip-document-title" className={styles.payPeriod}>{periodLabel}</div>
              <div className={styles.ref}>{t(`${NS}.text_payslip_id`, "Payslip ID")}: <strong>{doc.displayCode}</strong></div>
              <div className={styles.ref}>{t(`${NS}.text_payslip_file_ref`, "File ref")}: <strong>{fileName}</strong></div>
            </div>
          </header>

          {/* Document title, centred under the letterhead. */}
          <div className={styles.docTitleBand}><span className={styles.docBadge}>{t(`${NS}.text_payslip_badge`, "Salary advice · Payslip")}</span></div>

          <section className={styles.employeeStrip} aria-label={t(`${NS}.text_payslip_employee_details`, "Employee details")}>
            {meta.map((item) => (
              <div key={item.label} className={styles.metaItem}>
                <span className={styles.metaLabel}>{item.label}</span>
                <span className={item.subtle ? styles.metaValueSubtle : styles.metaValue}>{item.value}</span>
              </div>
            ))}
          </section>

          <section className={styles.summaryBand} aria-label={t(`${NS}.text_payslip_summary`, "Compensation summary")}>
            <div className={styles.summaryMetrics}>
              <div className={styles.metricGroup}>
                <span className={styles.metricLabel}>{t(`${NS}.text_payslip_gross_earnings`, "Gross earnings")}</span>
                <span className={styles.metricAmount}>{money(doc.grossMinor)}</span>
              </div>
              <div className={styles.metricDivider} aria-hidden="true" />
              <div className={styles.metricGroup}>
                <span className={styles.metricLabel}>{t(`${NS}.text_total_deductions`, "Total deductions")}</span>
                <span className={styles.metricAmountDeduction}>{money(-doc.deductionsMinor)}</span>
              </div>
            </div>
            <div className={styles.netHero}>
              <div className={styles.netLabel}>{t(`${NS}.text_net_take_home`, "Net take-home pay")}</div>
              <div className={styles.netValue}>{money(doc.netMinor)}</div>
            </div>
          </section>

          <section className={styles.ledgerColumns} aria-label={t(`${NS}.text_payslip_breakdown`, "Earnings and deductions breakdown")}>
            {ledger(t(`${NS}.text_payslip_earnings`, "Earnings"), doc.earnings, t(`${NS}.text_payslip_gross_a`, "Gross earnings (A)"), doc.grossMinor)}
            {ledger(t(`${NS}.text_payslip_deductions_taxes`, "Deductions & taxes"), doc.deductions, t(`${NS}.text_payslip_deductions_b`, "Total deductions (B)"), doc.deductionsMinor)}
          </section>

          <section className={styles.takeHomeBar} aria-label={t(`${NS}.text_payslip_net_confirmation`, "Net pay confirmation")}>
            <div className={styles.wordsBlock}>
              {words && (
                <>
                  <span className={styles.wordsLabel}>{t(`${NS}.text_payslip_in_words`, "Net payable in words")}</span>
                  <span className={styles.wordsText}>{words}</span>
                </>
              )}
            </div>
            <div className={styles.takeHomeTotal}>
              <div className={styles.takeHomeLabel}>{t(`${NS}.text_payslip_net_a_minus_b`, "Net take-home pay (A − B)")}</div>
              <div className={styles.takeHomeAmount}>{money(doc.netMinor)}</div>
            </div>
          </section>

          <footer className={styles.docFooter}>
            <span className={styles.footerNote}>{t(`${NS}.text_payslip_footer`, "This is a system-generated payslip and does not require a physical signature.")}</span>
            <span>{t(`${NS}.text_payslip_generated_on`, "Generated on {date}", { date: generated })}</span>
          </footer>
        </div>
      </article>
      </div>
    </dialog>,
    globalThis.document.body,
  );
}
