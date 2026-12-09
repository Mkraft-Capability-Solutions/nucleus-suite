import { currencyDigits } from "@/lib/currencies";
import type { PdfLine, PdfPage } from "./simple-pdf";

/**
 * The page a payslip's PDF copy is rendered from. Pure, so the figures on the printed copy are
 * unit-tested: amounts are integer minor units formatted with Intl in the run's currency (ISO code
 * rather than a symbol, which the PDF's WinAnsi fonts cannot all draw), and the totals printed are
 * the ones the components add up to.
 */

export type PayslipPdfLine = { label: string; amountMinor: number };

export type PayslipPdfInput = {
  period: string | null;
  company: string | null;
  organisation: string | null;
  employeeName: string | null;
  employeeCode: string | null;
  designation: string | null;
  department: string | null;
  currency: string | null;
  /** Totals stored on the payslip when it was generated. */
  totals: { gross_minor?: unknown; deductions_minor?: unknown; net_minor?: unknown } | null;
  earnings: readonly PayslipPdfLine[];
  deductions: readonly PayslipPdfLine[];
  generatedAt: string | null;
  documentRef: string;
  locale?: string;
};

const DASH = "-";

function present(value: string | null | undefined): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text && text !== "null" && text !== "undefined" ? text : null;
}

function integerMinor(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

/** "INR 1,23,456.78", "JPY 250,000": exponent from the currency, never an assumed 2 decimals. */
export function pdfMoney(minor: number, currency: string, locale = "en-IN"): string {
  const digits = currencyDigits(currency);
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "code", minimumFractionDigits: digits, maximumFractionDigits: digits })
      .format(minor / 10 ** digits)
      .replace(/[  ]/g, " ");
  } catch {
    return `${currency} ${minor}`;
  }
}

/** "2026-10" → "October 2026"; anything else is shown as stored. */
export function periodLabel(period: string | null, locale = "en-IN"): string | null {
  const value = present(period);
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) return value;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return value;
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(Number(match[1]), month - 1, 1)));
}

function dayLabel(iso: string | null, locale: string): string | null {
  const value = present(iso);
  if (!value) return null;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return null;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(time));
}

export function payslipPdfPage(input: PayslipPdfInput): PdfPage {
  const locale = input.locale ?? "en-IN";
  const currency = present(input.currency)?.toUpperCase() ?? "INR";
  const money = (minor: number | null) => (minor === null ? DASH : pdfMoney(minor, currency, locale));
  const period = periodLabel(input.period, locale);

  const earningsMinor = input.earnings.reduce((sum, line) => sum + (integerMinor(line.amountMinor) ?? 0), 0);
  const deductionsMinor = input.deductions.reduce((sum, line) => sum + (integerMinor(line.amountMinor) ?? 0), 0);
  const hasLines = input.earnings.length + input.deductions.length > 0;
  // The components are the source of truth when they were recorded; the stored totals otherwise.
  const gross = hasLines ? earningsMinor : integerMinor(input.totals?.gross_minor);
  const deductions = hasLines ? deductionsMinor : integerMinor(input.totals?.deductions_minor);
  const storedNet = integerMinor(input.totals?.net_minor);
  const net = gross !== null && deductions !== null ? gross - deductions : storedNet;

  const name = present(input.employeeName);
  const code = present(input.employeeCode);
  const employee = name && code ? `${name} (${code})` : name ?? code ?? DASH;
  const subheading = [present(input.company), present(input.organisation)].filter((part, index, all) => part && all.indexOf(part) === index).join(" - ");

  const lineRows = (lines: readonly PayslipPdfLine[]): PdfLine[] =>
    lines.map((line) => ({ label: present(line.label) ?? DASH, value: money(integerMinor(line.amountMinor)) }));

  const sections: NonNullable<PdfPage["sections"]> = [];
  if (input.earnings.length) sections.push({ title: "Earnings", lines: [...lineRows(input.earnings), { label: "Total earnings", value: money(gross) }] });
  if (input.deductions.length) sections.push({ title: "Deductions", lines: [...lineRows(input.deductions), { label: "Total deductions", value: money(deductions) }] });
  sections.push({ title: "Pay", lines: [{ label: "Gross pay", value: money(gross) }, { label: "Deductions", value: money(deductions) }, { label: "Net pay", value: money(net) }] });

  const generated = dayLabel(input.generatedAt, locale);
  return {
    heading: period ? `Payslip ${period}` : "Payslip",
    subheading: subheading || undefined,
    lines: [
      { label: "Employee", value: employee },
      { label: "Designation", value: present(input.designation) ?? DASH },
      { label: "Department", value: present(input.department) ?? DASH },
      { label: "Pay period", value: period ?? DASH },
      { label: "Currency", value: currency },
    ],
    sections,
    footer: `Generated from the finalised payroll run${generated ? ` on ${generated}` : ""}. Document ${input.documentRef}.`,
  };
}
