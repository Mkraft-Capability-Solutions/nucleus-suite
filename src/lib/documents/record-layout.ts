import { PAGE_HEIGHT, PAGE_WIDTH, PDF_MUTED, PDF_RULE, PdfComposer, wrapText } from "./branded-pdf";
import { CONTENT_WIDTH, PDF_MARGIN, drawCompanyHeader, drawFooterRule, type CompanyIdentity } from "./company-header";
import { documentLabels, fill } from "./labels";
import { maskTail } from "./payslip-layout";

/**
 * The document record sheet: what the company holds on file about one of a person's documents (a passport, a visa,
 * a tax or national identity number, an education or medical certificate, a contract ...), drawn on the company
 * letterhead when the record is opened. It states the record and never reproduces the document itself; identifying
 * numbers are printed by their last four characters only, and a row is printed only when its value is on record.
 */

export type RecordKind = "pan" | "aadhaar" | "passport" | "visa" | "work_permit" | "education" | "other";

const KIND_PATTERNS: Array<[RegExp, RecordKind]> = [
  [/aadhaa?r/i, "aadhaar"], [/\bpan\b/i, "pan"], [/passport/i, "passport"], [/work\s*permit/i, "work_permit"], [/\bvisa\b/i, "visa"],
  [/degree|educat|marksheet|diploma|transcript/i, "education"],
];

/**
 * The kind of record, read from the title's own words (before " - <person>"). The document type is not consulted:
 * where it disagrees with the title, the sheet would print one document's number on another document's record.
 */
export function recordKind(title: string): RecordKind {
  const subject = title.split(/\s+[-–—]\s+/)[0] ?? title;
  for (const [pattern, kind] of KIND_PATTERNS) if (pattern.test(subject)) return kind;
  return "other";
}

/** What the employee record holds for the identity documents (already reduced to last-four where the column is). */
export type RecordHolder = {
  panNumber: string | null; aadhaarLast4: string | null; passportLast4: string | null; visaLast4: string | null; workPermitNumber: string | null;
  passportIssuedOn: string | null; passportExpiresOn: string | null; passportCountry: string | null;
  visaIssuedOn: string | null; visaExpiresOn: string | null; visaCountry: string | null; workPermitExpiresOn: string | null;
  institute: string | null;
};

export type RecordFacts = { number: string | null; issuedOn: string | null; expiresOn: string | null; issuer: string | null };

const MASK = "XXXX";
const lastFour = (value: string | null): string | null => {
  const text = (value ?? "").replace(/\s+/g, "");
  return text ? `${MASK}${text.slice(-4)}` : null;
};

/**
 * The identifying number (masked), dates and issuer for one record. The document's own dates win; the employee
 * record fills what the document does not carry. A value that is not on record stays null and is not printed.
 */
export function recordFacts(kind: RecordKind, document: { code: string | null; issuedOn: string | null; expiresOn: string | null }, holder: RecordHolder): RecordFacts {
  const own = maskTail(document.code);
  const byKind: Record<RecordKind, RecordFacts> = {
    pan: { number: maskTail(holder.panNumber), issuedOn: null, expiresOn: null, issuer: null },
    aadhaar: { number: lastFour(holder.aadhaarLast4), issuedOn: null, expiresOn: null, issuer: null },
    passport: { number: lastFour(holder.passportLast4), issuedOn: holder.passportIssuedOn, expiresOn: holder.passportExpiresOn, issuer: holder.passportCountry },
    visa: { number: lastFour(holder.visaLast4), issuedOn: holder.visaIssuedOn, expiresOn: holder.visaExpiresOn, issuer: holder.visaCountry },
    work_permit: { number: maskTail(holder.workPermitNumber), issuedOn: null, expiresOn: holder.workPermitExpiresOn, issuer: null },
    education: { number: null, issuedOn: null, expiresOn: null, issuer: holder.institute },
    other: { number: null, issuedOn: null, expiresOn: null, issuer: null },
  };
  const held = byKind[kind];
  return { number: held.number ?? own, issuedOn: document.issuedOn ?? held.issuedOn, expiresOn: document.expiresOn ?? held.expiresOn, issuer: held.issuer };
}

export type RecordPdfInput = {
  identity: CompanyIdentity;
  /** The document's title as filed. */
  title: string;
  /** Label and value pairs in print order; pass only values that are on record. */
  rows: Array<{ label: string; value: string }>;
  /** Whether an identifying number is among the rows (adds the masking note). */
  masked: boolean;
  /** The day the sheet was produced (already locale-formatted); shown in the footer. */
  generatedOn: string | null;
  locale?: string;
};

const FOOTER_HEIGHT = 46;
const LABEL_WIDTH = 150;
const ROW_GAP = 9;

export function renderRecordPdf(input: RecordPdfInput): Uint8Array {
  const labels = documentLabels(input.locale ?? "en-IN");
  const t = labels.record;
  const { identity } = input;
  const page = new PdfComposer((composer) => drawCompanyHeader(composer, identity, PDF_MARGIN));
  const floor = PAGE_HEIGHT - PDF_MARGIN - FOOTER_HEIGHT - 6;
  let y = page.addPage();
  const ensure = (height: number) => { if (y + height > floor) y = page.addPage(); };

  page.text(PDF_MARGIN, y + 9, t.heading.toUpperCase(), { size: 9, font: "bold", fill: identity.accent });
  y += 18;
  y = page.paragraph(PDF_MARGIN, y, input.title, CONTENT_WIDTH, { size: 15, font: "bold", leading: 19 }) + 10;
  page.line(PDF_MARGIN, y, PDF_MARGIN + CONTENT_WIDTH, y, PDF_RULE);
  y += ROW_GAP;

  const valueX = PDF_MARGIN + LABEL_WIDTH;
  const valueWidth = CONTENT_WIDTH - LABEL_WIDTH;
  for (const row of input.rows) {
    if (!row.value.trim()) continue;
    const lines = wrapText(row.value, 10.5, "bold", valueWidth);
    ensure(lines.length * 14 + ROW_GAP * 2);
    page.text(PDF_MARGIN, y + 10, row.label, { size: 9.5, fill: PDF_MUTED });
    for (const line of lines) { page.text(valueX, y + 10, line, { size: 10.5, font: "bold" }); y += 14; }
    y += ROW_GAP - 3;
    page.line(PDF_MARGIN, y, PDF_MARGIN + CONTENT_WIDTH, y, PDF_RULE);
    y += ROW_GAP;
  }

  const notes = [fill(t.note, { company: identity.legalName }), input.masked ? t.maskNote : null].filter((note): note is string => Boolean(note));
  y += 8;
  for (const note of notes) {
    ensure(wrapText(note, 9, "regular", CONTENT_WIDTH).length * 12.5 + 6);
    y = page.paragraph(PDF_MARGIN, y, note, CONTENT_WIDTH, { size: 9, fill: PDF_MUTED, leading: 12.5 }) + 6;
  }

  const total = page.pageCount;
  for (let index = 0; index < total; index += 1) {
    page.onPage(index, () => {
      const top = PAGE_HEIGHT - PDF_MARGIN - FOOTER_HEIGHT + 8;
      drawFooterRule(page, top);
      page.rect(0, PAGE_HEIGHT - 6, PAGE_WIDTH, 6, identity.accent);
      const office = identity.registeredOffice ? `${labels.letter.registeredOffice}: ${identity.registeredOffice}` : null;
      const cin = identity.cin ? `${labels.letter.cin}: ${identity.cin}` : null;
      const line = [identity.letterhead.footerNote, office, cin, input.generatedOn ? fill(labels.letter.generatedOn, { date: input.generatedOn }) : null].filter(Boolean).join("   |   ");
      page.paragraph(PDF_MARGIN, top + 4, line, CONTENT_WIDTH - 70, { size: 8, fill: PDF_MUTED, leading: 10.5 });
      page.text(PAGE_WIDTH - PDF_MARGIN, top + 14, fill(labels.letter.page, { page: index + 1, total }), { size: 8, fill: PDF_MUTED, align: "right" });
    });
  }
  return page.render();
}
