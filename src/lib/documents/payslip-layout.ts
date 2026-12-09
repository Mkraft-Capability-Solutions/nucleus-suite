import { currencyDigits } from "@/lib/currencies";
import { PAGE_HEIGHT, PAGE_WIDTH, PDF_MUTED, PDF_RULE, PdfComposer, mixWithWhite, wrapText } from "./branded-pdf";
import { CONTENT_WIDTH, PDF_MARGIN, drawCompanyHeader, drawFooterRule, footerContact, type CompanyIdentity } from "./company-header";
import { documentLabels, fill } from "./labels";
import { amountInWords } from "./number-words";
import { pdfMoney, periodLabel, type PayslipPdfLine } from "./payslip-pdf";

export type BrandedPayslipInput = {
  identity: CompanyIdentity;
  period: string | null;
  employee: {
    name: string | null; code: string | null; designation: string | null; department: string | null; location: string | null;
    joiningDate: string | null; bankName: string | null; bankAccountMasked: string | null; panMasked: string | null; uan: string | null; esiNumber: string | null;
  };
  payDays: number | null;
  lopDays: number | null;
  currency: string;
  earnings: readonly PayslipPdfLine[];
  deductions: readonly PayslipPdfLine[];
  employerContributions: readonly PayslipPdfLine[];
  /** Stored totals used when the component lines were not recorded. */
  totals: { grossMinor: number | null; deductionsMinor: number | null; netMinor: number | null };
  generatedAt: string | null;
  documentRef: string;
  locale?: string;
};

/** "XXXXXX1234" - only the last four characters survive. */
export function maskTail(value: string | null | undefined, keep = 4): string | null {
  const text = (value ?? "").replace(/\s+/g, "");
  if (!text) return null;
  return text.length <= keep ? text : `${"X".repeat(text.length - keep)}${text.slice(-keep)}`;
}

function longDate(iso: string | null, locale: string): string | null {
  const time = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(time) ? null : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(time));
}

const sum = (lines: readonly PayslipPdfLine[]) => lines.reduce((total, line) => total + Math.trunc(Number(line.amountMinor) || 0), 0);

/** The branded A4 payslip. Totals are the sums of the recorded lines; stored totals apply only when there are none. */
export function renderBrandedPayslip(input: BrandedPayslipInput): Uint8Array {
  const locale = input.locale ?? "en-IN";
  const labels = documentLabels(locale);
  const t = labels.payslip;
  const { identity } = input;
  const accent = identity.accent;
  const money = (minor: number | null) => (minor === null ? t.notRecorded : pdfMoney(minor, input.currency, locale));
  const hasLines = input.earnings.length + input.deductions.length > 0;
  const gross = hasLines ? sum(input.earnings) : input.totals.grossMinor;
  const deducted = hasLines ? sum(input.deductions) : input.totals.deductionsMinor;
  const net = gross !== null && deducted !== null ? gross - deducted : input.totals.netMinor;

  const footerHeight = 40;
  const floor = PAGE_HEIGHT - PDF_MARGIN - footerHeight;
  const page = new PdfComposer((composer) => { composer.rect(0, 0, PAGE_WIDTH, 6, accent); return drawCompanyHeader(composer, identity, PDF_MARGIN, { registrations: true }); });
  let y = page.addPage();

  const period = periodLabel(input.period, locale);
  page.rect(PDF_MARGIN, y, CONTENT_WIDTH, 28, mixWithWhite(accent, 0.1));
  page.text(PDF_MARGIN + 12, y + 18.5, fill(t.title, { period: period ?? t.notRecorded }), { size: 13, font: "bold" });
  y += 28 + 12;

  // Employee block: four columns (label, value, label, value).
  const e = input.employee;
  const cell = (label: string, value: string | null) => ({ label, value: value ?? t.notRecorded });
  const pairs = [
    [cell(t.employeeName, e.name), cell(t.employeeCode, e.code)],
    [cell(t.designation, e.designation), cell(t.department, e.department)],
    [cell(t.location, e.location), cell(t.joiningDate, longDate(e.joiningDate, locale))],
    [cell(t.bankAccount, [e.bankName, e.bankAccountMasked].filter(Boolean).join(" ") || null), cell(t.pan, e.panMasked)],
    ...(e.uan || e.esiNumber ? [[cell(t.uan, e.uan), cell(t.esiNumber, e.esiNumber)]] : []),
    [cell(t.payDays, input.payDays === null ? null : String(input.payDays)), cell(t.lopDays, input.lopDays === null ? null : String(input.lopDays))],
  ];
  const half = CONTENT_WIDTH / 2;
  const valueOffset = 92;
  for (const [left, right] of pairs) {
    for (const [index, item] of [left, right].entries()) {
      if (!item) continue;
      const x = PDF_MARGIN + index * half + 4;
      page.text(x, y + 9, item.label, { size: 8.5, fill: PDF_MUTED });
      const lines = wrapText(item.value, 9.5, "bold", half - valueOffset - 8);
      page.text(x + valueOffset, y + 9, lines[0] ?? "", { size: 9.5, font: "bold" });
    }
    y += 17;
  }
  y += 6;

  // Earnings | Deductions.
  const columnWidth = (CONTENT_WIDTH - 12) / 2;
  const columns = [
    { x: PDF_MARGIN, title: t.earnings, lines: input.earnings, total: { label: t.grossEarnings, value: gross } },
    { x: PDF_MARGIN + columnWidth + 12, title: t.deductions, lines: input.deductions, total: { label: t.totalDeductions, value: deducted } },
  ];
  const rowCount = Math.max(input.earnings.length, input.deductions.length, 1);
  const rowHeight = 18;
  const headerHeight = 22;
  const tableHeight = headerHeight + rowCount * rowHeight + 24;
  if (y + tableHeight > floor - 90) { y = floor; }
  const top = y;
  for (const column of columns) {
    page.rect(column.x, top, columnWidth, headerHeight, accent);
    page.text(column.x + 10, top + 14.5, column.title, { size: 9.5, font: "bold", fill: [1, 1, 1] });
    page.text(column.x + columnWidth - 10, top + 14.5, t.amount, { size: 9.5, font: "bold", fill: [1, 1, 1], align: "right" });
    column.lines.forEach((line, index) => {
      const rowTop = top + headerHeight + index * rowHeight;
      if (index % 2 === 1) page.rect(column.x, rowTop, columnWidth, rowHeight, mixWithWhite(accent, 0.05));
      page.text(column.x + 10, rowTop + 12.5, line.label, { size: 9 });
      page.text(column.x + columnWidth - 10, rowTop + 12.5, money(Math.trunc(Number(line.amountMinor) || 0)), { size: 9, align: "right" });
    });
    const totalTop = top + headerHeight + rowCount * rowHeight;
    page.line(column.x, totalTop, column.x + columnWidth, totalTop, accent, 1);
    page.text(column.x + 10, totalTop + 15.5, column.total.label, { size: 9.5, font: "bold" });
    page.text(column.x + columnWidth - 10, totalTop + 15.5, money(column.total.value), { size: 9.5, font: "bold", align: "right" });
    page.box(column.x, top, columnWidth, tableHeight, PDF_RULE, 0.8);
  }
  y = top + tableHeight + 14;

  // Net pay.
  page.rect(PDF_MARGIN, y, CONTENT_WIDTH, 34, mixWithWhite(accent, 0.14));
  page.line(PDF_MARGIN, y, PDF_MARGIN, y + 34, accent, 3);
  page.text(PDF_MARGIN + 14, y + 22, t.netPay, { size: 12, font: "bold" });
  page.text(PDF_MARGIN + CONTENT_WIDTH - 12, y + 22, money(net), { size: 14, font: "bold", align: "right" });
  y += 34 + 10;
  if (net !== null) {
    const words = amountInWords(net, input.currency, currencyDigits(input.currency), labels.words);
    page.text(PDF_MARGIN, y + 9, `${t.netPayInWords}:`, { size: 8.5, fill: PDF_MUTED });
    y = page.paragraph(PDF_MARGIN + 92, y, words, CONTENT_WIDTH - 92, { size: 9, font: "bold", leading: 12 }) + 8;
  }

  if (input.employerContributions.length) {
    y += 4;
    page.text(PDF_MARGIN, y + 10, t.employerContributions, { size: 10, font: "bold" });
    y += 18;
    for (const line of input.employerContributions) {
      page.text(PDF_MARGIN + 4, y + 9, line.label, { size: 9 });
      page.text(PDF_MARGIN + 260, y + 9, money(Math.trunc(Number(line.amountMinor) || 0)), { size: 9, align: "right" });
      y += 14;
    }
  }

  // Footer.
  const generated = longDate(input.generatedAt, locale);
  const footerTop = PAGE_HEIGHT - PDF_MARGIN - footerHeight + 10;
  drawFooterRule(page, footerTop);
  page.text(PDF_MARGIN, footerTop + 14, t.systemGenerated, { size: 8, fill: PDF_MUTED });
  const meta = [generated ? fill(t.generatedOn, { date: generated }) : null, fill(t.documentRef, { ref: input.documentRef }), footerContact(identity)].filter(Boolean).join("   |   ");
  page.text(PDF_MARGIN, footerTop + 26, meta, { size: 8, fill: PDF_MUTED });
  return page.render();
}
