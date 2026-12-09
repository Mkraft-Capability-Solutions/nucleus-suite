import { describe, expect, it } from "vitest";
import { payslipPdfPage, pdfMoney, periodLabel, type PayslipPdfInput } from "./payslip-pdf";
import { renderPdf } from "./simple-pdf";

const base: PayslipPdfInput = {
  period: "2026-10",
  company: "Asterwood Foods Pvt Ltd",
  organisation: "Asterwood Group",
  employeeName: "Ananya Iyer",
  employeeCode: "EMP-0042",
  designation: "Process Engineer",
  department: "Quality",
  currency: "INR",
  totals: { gross_minor: 8_500_050, deductions_minor: 1_200_025, net_minor: 7_300_025 },
  earnings: [{ label: "Basic", amountMinor: 5_000_000 }, { label: "HRA", amountMinor: 2_500_000 }, { label: "Special allowance", amountMinor: 1_000_050 }],
  deductions: [{ label: "Provident fund", amountMinor: 600_000 }, { label: "Professional tax", amountMinor: 20_000 }, { label: "Income tax (TDS)", amountMinor: 580_025 }],
  generatedAt: "2026-10-31T18:30:00Z",
  documentRef: "DOC-2026-10-0042",
};

const values = (page: ReturnType<typeof payslipPdfPage>) =>
  [page.heading, page.subheading ?? "", page.footer ?? "", ...page.lines.map((line) => `${line.label} ${line.value}`), ...(page.sections ?? []).flatMap((section) => [section.title, ...section.lines.map((line) => `${line.label} ${line.value}`)])].join("\n");

const pay = (page: ReturnType<typeof payslipPdfPage>, label: string) => page.sections?.find((section) => section.title === "Pay")?.lines.find((line) => line.label === label)?.value;

describe("payslip PDF copy", () => {
  it("UT: payslip-pdf prints component lines and gross - deductions = net in INR minor units", () => {
    const page = payslipPdfPage(base);
    expect(page.sections?.map((section) => section.title)).toEqual(["Earnings", "Deductions", "Pay"]);
    expect(pay(page, "Gross pay")).toBe("INR 85,000.50");
    expect(pay(page, "Deductions")).toBe("INR 12,000.25");
    expect(pay(page, "Net pay")).toBe("INR 73,000.25");
    expect(page.heading).toBe("Payslip October 2026");
    expect(values(page)).not.toMatch(/undefined|null|NaN|\{\{/);
  });

  it("UT: payslip-pdf uses the currency exponent instead of dividing every currency by 100", () => {
    expect(pdfMoney(250_000, "JPY", "en-US")).toBe("JPY 250,000");
    expect(pdfMoney(1_250, "KWD", "en-US")).toBe("KWD 1.250");
    expect(pdfMoney(150_050, "USD", "en-US")).toBe("USD 1,500.50");
  });

  it("UT: payslip-pdf derives net from gross and deductions when stored totals disagree", () => {
    const page = payslipPdfPage({ ...base, earnings: [], deductions: [], totals: { gross_minor: 100_000, deductions_minor: 10_000, net_minor: 95_000 } });
    expect(pay(page, "Net pay")).toBe("INR 900.00");
  });

  it("UT: payslip-pdf never prints undefined or null for missing fields", () => {
    const page = payslipPdfPage({ ...base, period: null, company: null, designation: null, department: "null", employeeName: null, totals: null, earnings: [], deductions: [], generatedAt: "not-a-date" });
    expect(values(page)).not.toMatch(/undefined|null|NaN/);
    expect(pay(page, "Net pay")).toBe("-");
    const pdf = Buffer.from(renderPdf(page)).toString("latin1");
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("UT: payslip-pdf renders a valid PDF without the rupee glyph", () => {
    const pdf = Buffer.from(renderPdf(payslipPdfPage(base))).toString("latin1");
    expect(pdf).toContain("(INR 73,000.25) Tj");
    expect(pdf).toContain("Income tax \\(TDS\\)");
    expect(pdf).not.toContain("?");
    expect(periodLabel("2026-13")).toBe("2026-13");
  });
});
