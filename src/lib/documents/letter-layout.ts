import { PAGE_HEIGHT, PAGE_WIDTH, PDF_MUTED, PdfComposer, wrapText } from "./branded-pdf";
import { CONTENT_WIDTH, PDF_MARGIN, drawCompanyHeader, drawFooterRule, type CompanyIdentity } from "./company-header";
import { documentLabels, fill } from "./labels";

export type LetterPdfInput = {
  identity: CompanyIdentity;
  /** Issue date as printed (already locale-formatted). */
  dateText: string;
  /** The day the PDF was produced; shown in the footer only, never as the letter date. */
  generatedOn?: string | null;
  reference: string | null;
  addressee: string[];
  subject: string;
  /** Salutation line; when null the locale's "Dear {name}," is built from `salutationName`. */
  salutationName: string | null;
  /** Body paragraphs separated by blank lines. */
  body: string;
  /** Signatory: falls back to the letterhead configuration, then the generic label. */
  signatoryName: string | null;
  signatoryDesignation: string | null;
  locale?: string;
};

const FOOTER_HEIGHT = 46;

/** A letter on the company's letterhead: header on every page, registered office / CIN / page number in the footer. */
export function renderLetterPdf(input: LetterPdfInput): Uint8Array {
  const labels = documentLabels(input.locale ?? "en-IN");
  const t = labels.letter;
  const { identity } = input;
  const page = new PdfComposer((composer) => drawCompanyHeader(composer, identity, PDF_MARGIN));
  const floor = PAGE_HEIGHT - PDF_MARGIN - FOOTER_HEIGHT - 6;
  let y = page.addPage();
  const ensure = (height: number) => { if (y + height > floor) y = page.addPage(); };

  page.text(PDF_MARGIN, y + 10, `${t.date}: ${input.dateText}`, { size: 10 });
  if (input.reference) page.text(PDF_MARGIN + CONTENT_WIDTH, y + 10, `${t.reference}: ${input.reference}`, { size: 10, align: "right" });
  y += 28;
  for (const line of input.addressee.filter(Boolean)) { page.text(PDF_MARGIN, y + 10, line, { size: 10, font: line === input.addressee[0] ? "bold" : "regular" }); y += 14; }
  y += 10;
  y = page.paragraph(PDF_MARGIN, y, `${t.subject}: ${input.subject}`, CONTENT_WIDTH, { size: 10.5, font: "bold", leading: 14 }) + 10;
  if (input.salutationName) { page.text(PDF_MARGIN, y + 10, fill(t.dear, { name: input.salutationName }), { size: 10 }); y += 22; }

  for (const paragraph of input.body.split(/\n{2,}/)) {
    const text = paragraph.trim();
    if (!text) continue;
    const lineCount = text.split(/\n/).length;
    ensure(Math.min(lineCount, 3) * 14 + 8);
    // A paragraph may split across pages: draw line by line.
    for (const line of text.split(/\n/)) {
      let cursor = y;
      for (const wrapped of wrapForBody(line)) { ensure(14); cursor = y; page.text(PDF_MARGIN, cursor + 10, wrapped, { size: 10 }); y += 14; }
    }
    y += 8;
  }

  ensure(110);
  y += 6;
  page.text(PDF_MARGIN, y + 10, t.closing, { size: 10 });
  y += 18;
  page.text(PDF_MARGIN, y + 10, fill(t.forCompany, { company: identity.legalName }), { size: 10, font: "bold" });
  y += 54;
  const signatory = input.signatoryName ?? identity.letterhead.signatoryName;
  const designation = input.signatoryDesignation ?? identity.letterhead.signatoryDesignation ?? (signatory ? null : t.authorisedSignatory);
  if (signatory) { page.text(PDF_MARGIN, y + 10, signatory, { size: 10, font: "bold" }); y += 14; }
  if (designation) page.text(PDF_MARGIN, y + 10, designation, { size: 9.5, fill: PDF_MUTED });

  const total = page.pageCount;
  for (let index = 0; index < total; index += 1) {
    page.onPage(index, () => {
      const top = PAGE_HEIGHT - PDF_MARGIN - FOOTER_HEIGHT + 8;
      drawFooterRule(page, top);
      page.rect(0, PAGE_HEIGHT - 6, PAGE_WIDTH, 6, identity.accent);
      const office = identity.registeredOffice ? `${t.registeredOffice}: ${identity.registeredOffice}` : null;
      const cin = identity.cin ? `${t.cin}: ${identity.cin}` : null;
      const line = [identity.letterhead.footerNote, office, cin, input.generatedOn ? fill(t.generatedOn, { date: input.generatedOn }) : null].filter(Boolean).join("   |   ");
      page.paragraph(PDF_MARGIN, top + 4, line, CONTENT_WIDTH - 70, { size: 8, fill: PDF_MUTED, leading: 10.5 });
      page.text(PAGE_WIDTH - PDF_MARGIN, top + 14, fill(t.page, { page: index + 1, total }), { size: 8, fill: PDF_MUTED, align: "right" });
    });
  }
  return page.render();
}

function wrapForBody(line: string): string[] {
  return line.trim() ? wrapText(line, 10, "regular", CONTENT_WIDTH) : [""];
}
