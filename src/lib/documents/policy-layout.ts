import { PAGE_HEIGHT, PAGE_WIDTH, PDF_MUTED, PdfComposer, mixWithWhite } from "./branded-pdf";
import { CONTENT_WIDTH, PDF_MARGIN, drawCompanyHeader, drawFooterRule, type CompanyIdentity } from "./company-header";
import { documentLabels, fill } from "./labels";

export type PolicyPdfInput = {
  identity: CompanyIdentity;
  title: string;
  reference: string | null;
  version: string;
  effectiveFrom: string | null;
  owner: string | null;
  generatedOn: string;
  locale?: string;
};

/** A policy document's controlled copy on the company letterhead: title band, reference/version/effective date/owner, scope note. */
export function renderPolicyPdf(input: PolicyPdfInput): Uint8Array {
  const t = documentLabels(input.locale ?? "en-IN").policy;
  const letter = documentLabels(input.locale ?? "en-IN").letter;
  const { identity } = input;
  const page = new PdfComposer((composer) => drawCompanyHeader(composer, identity, PDF_MARGIN));
  let y = page.addPage();
  y += 16;
  page.rect(PDF_MARGIN, y, CONTENT_WIDTH, 44, mixWithWhite(identity.accent, 0.1));
  page.line(PDF_MARGIN, y, PDF_MARGIN, y + 44, identity.accent, 3);
  y = page.paragraph(PDF_MARGIN + 16, y + 10, input.title, CONTENT_WIDTH - 32, { size: 18, font: "bold", leading: 22 }) + 24;
  const rows: Array<[string, string | null]> = [
    [t.reference, input.reference], [t.effectiveFrom, input.effectiveFrom], [t.status, t.active], [t.owner, input.owner],
  ];
  page.text(PDF_MARGIN + 4, y + 10, fill(t.version, { version: input.version }), { size: 10.5, font: "bold" });
  y += 22;
  for (const [label, value] of rows) {
    if (!value) continue;
    page.text(PDF_MARGIN + 4, y + 10, label, { size: 9.5, fill: PDF_MUTED });
    page.text(PDF_MARGIN + 140, y + 10, value, { size: 10.5, font: "bold" });
    y += 20;
  }
  y += 14;
  page.paragraph(PDF_MARGIN + 4, y, fill(t.coverNote, { company: identity.legalName }), CONTENT_WIDTH - 8, { size: 10.5, leading: 15 });
  const top = PAGE_HEIGHT - PDF_MARGIN - 38;
  drawFooterRule(page, top);
  page.rect(0, PAGE_HEIGHT - 6, PAGE_WIDTH, 6, identity.accent);
  const office = identity.registeredOffice ? `${letter.registeredOffice}: ${identity.registeredOffice}` : null;
  const cin = identity.cin ? `${letter.cin}: ${identity.cin}` : null;
  page.paragraph(PDF_MARGIN, top + 4, [office, cin, fill(letter.generatedOn, { date: input.generatedOn })].filter(Boolean).join("   |   "), CONTENT_WIDTH, { size: 8, fill: PDF_MUTED, leading: 10.5 });
  return page.render();
}
