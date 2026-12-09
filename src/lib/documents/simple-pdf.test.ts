import { describe, expect, it } from "vitest";
import { pdfText, renderPdf, wrap } from "./simple-pdf";

const asText = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

/** Structural sanity: header, trailer, startxref → xref, and one xref offset per object. */
function assertValidPdf(pdf: string) {
  expect(pdf.startsWith("%PDF-1.4")).toBe(true);
  expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
  const xref = Number(/startxref\n(\d+)/.exec(pdf)?.[1]);
  expect(pdf.slice(xref, xref + 4)).toBe("xref");
  const objects = [...pdf.matchAll(/^(\d+) 0 obj$/gm)].map((match) => Number(match[1]));
  const size = Number(/\/Size (\d+)/.exec(pdf)?.[1]);
  expect(objects.length).toBe(size - 1);
  const entries = [...pdf.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((match) => Number(match[1]));
  expect(entries.length).toBe(objects.length);
  entries.forEach((offset, index) => expect(pdf.slice(offset, offset + `${index + 1} 0 obj`.length)).toBe(`${index + 1} 0 obj`));
}

/** Every text baseline drawn, per page content stream. */
function baselines(pdf: string): number[] {
  return [...pdf.matchAll(/Tf (\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) Td/g)].map((match) => Number(match[2]));
}

describe("simple PDF writer", () => {
  it("UT: simple-pdf flows rows past one A4 page onto further pages instead of drawing below the page", () => {
    const lines = Array.from({ length: 90 }, (_, index) => ({ label: `Component ${index + 1}`, value: `INR ${index + 1},000.00` }));
    const pdf = asText(renderPdf({ heading: "Payslip October 2026", lines, footer: "Generated from the finalised payroll run." }));
    assertValidPdf(pdf);
    const count = Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(pdf)?.[1]);
    expect(count).toBeGreaterThan(1);
    expect(Math.min(...baselines(pdf))).toBeGreaterThan(0);
    expect(pdf).toContain(`Page ${count} of ${count}`);
    expect(pdf).toContain("Component 90");
  });

  it("UT: simple-pdf hard-splits a word longer than the value column", () => {
    const email = `${"a".repeat(120)}@example.com`;
    const parts = wrap(email, 56);
    expect(parts.every((part) => part.length <= 56)).toBe(true);
    expect(parts.join("")).toBe(email);
  });

  it("UT: simple-pdf wraps long labels instead of overprinting the value column", () => {
    const pdf = asText(renderPdf({ heading: "Copy", lines: [{ label: "Employer contribution to the national pension system", value: "INR 1,200.00" }] }));
    expect(pdf).toContain("(Employer contribution to the)");
    expect(pdf).toContain("(national pension system)");
  });

  it("UT: simple-pdf escapes PDF string delimiters and maps non-WinAnsi glyphs", () => {
    expect(pdfText("Rao (HR) \\ Ops")).toBe("Rao \\(HR\\) \\\\ Ops");
    expect(pdfText("₹1,000 – net")).toBe("Rs 1,000 - net");
    expect(pdfText("Line one\nLine two\tend")).toBe("Line one Line two end");
    expect(pdfText("€5")).toBe("EUR 5");
    const pdf = asText(renderPdf({ heading: "Ananya (Iyer)", lines: [{ label: "Note", value: "a) b\\c ✓" }] }));
    assertValidPdf(pdf);
    expect(pdf).toContain("(Ananya \\(Iyer\\)) Tj");
    expect(pdf).not.toMatch(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF\xE2\xE3\xCF\xD3]/);
  });
});
