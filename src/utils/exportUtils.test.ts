import { describe, expect, it } from "vitest";
import { buildPrintableDocumentHtml, escapePrintText } from "./exportUtils";

describe("printable document export", () => {
  it("UT: printable document repeats table headers and keeps rows on one page when printed", () => {
    const html = buildPrintableDocumentHtml("Payslip", { Period: "October 2026" }, ["Component", "Amount"], [["Basic", "₹50,000.00"]], { organisation: "Asterwood Foods" });
    expect(html).toContain("thead { display: table-header-group; }");
    expect(html).toMatch(/tr, \.meta-grid > div \{ break-inside: avoid;/);
    expect(html).toContain("overflow-wrap: anywhere");
    expect(html).toContain("@media print");
    expect(html).toMatch(/\.no-print-bar \{ display: none !important; \}/);
  });

  it("UT: printable document escapes user data passed through escapePrintText", () => {
    const vendor = escapePrintText(`<img src=x onerror="alert(1)"> & Sons`);
    const html = buildPrintableDocumentHtml(vendor, { [escapePrintText("Vendor / Agency")]: vendor }, [], []);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Sons");
    expect(html).not.toMatch(/undefined|NaN/);
  });
});
