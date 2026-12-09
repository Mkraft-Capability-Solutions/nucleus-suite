import { describe, expect, it } from "vitest";
import { GLYPH_TABLE_LENGTH, GLYPH_TABLE_LENGTH_BOLD, PdfComposer, textWidth, wrapText } from "./branded-pdf";
import { emptyIdentity } from "./company-header";
import { renderLetterPdf } from "./letter-layout";
import { amountInWords } from "./number-words";
import { documentLabels } from "./labels";
import { maskTail, renderBrandedPayslip } from "./payslip-layout";

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");
const identity = { ...emptyIdentity("Acme Industries Pvt Ltd"), addressLines: ["Pune, Maharashtra"], registrations: [{ label: "CIN", value: "U00000MH2020PTC000001" }], cin: "U00000MH2020PTC000001", registeredOffice: "Pune, Maharashtra", website: "acme.example" };

describe("branded pdf composer", () => {
  it("has a metric for every printable ASCII glyph", () => {
    expect(GLYPH_TABLE_LENGTH).toBe(95);
    expect(GLYPH_TABLE_LENGTH_BOLD).toBe(95);
    expect(textWidth("iiii", 10)).toBeLessThan(textWidth("WWWW", 10));
  });
  it("wraps inside the width and splits over-long words", () => {
    for (const line of wrapText("alpha beta gamma delta epsilon zeta supercalifragilisticexpialidocious", 10, "regular", 80)) expect(textWidth(line, 10)).toBeLessThanOrEqual(80);
  });
  it("writes a valid single-page document", () => {
    const composer = new PdfComposer();
    composer.addPage();
    composer.text(40, 60, "Hello (world)");
    const pdf = latin1(composer.render());
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("/Count 1");
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
  });
});

describe("payslip and letter on the company's identity", () => {
  it("prints the company, period and Decimal-safe totals", () => {
    const pdf = latin1(renderBrandedPayslip({
      identity, period: "2026-10",
      employee: { name: "Asha Rao", code: "E1", designation: "Analyst", department: "Finance", location: "Pune", joiningDate: "2024-01-15", bankName: "Bank", bankAccountMasked: maskTail("123456789012"), panMasked: maskTail("ABCDE1234F"), uan: null, esiNumber: null },
      payDays: 30, lopDays: 0, currency: "INR",
      earnings: [{ label: "Basic", amountMinor: 5_000_000 }, { label: "HRA", amountMinor: 2_000_000 }], deductions: [{ label: "PF", amountMinor: 600_000 }], employerContributions: [],
      totals: { grossMinor: null, deductionsMinor: null, netMinor: null }, generatedAt: "2026-11-01T00:00:00Z", documentRef: "D1", locale: "en-IN",
    }));
    expect(pdf).toContain("Acme Industries Pvt Ltd");
    expect(pdf).toContain("Payslip for October 2026");
    expect(pdf).toContain("INR 64,000.00");
    expect(pdf).toContain("Rupees Sixty Four Thousand only");
    expect(pdf).toContain("XXXXXXXX9012");
    expect(pdf).toContain("This is a system-generated payslip");
  });
  it("puts the letterhead on every page and numbers them", () => {
    const body = Array.from({ length: 90 }, (_, index) => `Paragraph ${index} ${"text ".repeat(30)}`).join("\n\n");
    const pdf = latin1(renderLetterPdf({ identity, dateText: "1 November 2026", reference: "REF/1", addressee: ["A B"], subject: "Offer", salutationName: "A", body, signatoryName: "H R", signatoryDesignation: "HR Head" }));
    const pages = Number(/\/Count (\d+)/.exec(pdf)?.[1]);
    expect(pages).toBeGreaterThan(1);
    expect(pdf.split("Acme Industries Pvt Ltd").length - 1).toBeGreaterThanOrEqual(pages);
    expect(pdf).toContain(`Page ${pages} of ${pages}`);
    expect(pdf).toContain("Registered office: Pune, Maharashtra");
  });
});

describe("amount in words", () => {
  const words = documentLabels("en").words;
  it("uses lakh and crore for INR and millions elsewhere", () => {
    expect(amountInWords(12_345_050, "INR", 2, words)).toBe("Rupees One Lakh Twenty Three Thousand Four Hundred Fifty and Fifty Paise only");
    expect(amountInWords(125_000_000, "USD", 2, words)).toBe("US Dollars One Million Two Hundred Fifty Thousand only");
    expect(amountInWords(0, "INR", 2, words)).toBe("Rupees Zero only");
  });
});
