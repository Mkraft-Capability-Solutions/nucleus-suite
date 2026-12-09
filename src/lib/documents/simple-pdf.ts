/**
 * A minimal, dependency-free PDF writer for record copies (a payslip, a document's digital copy):
 * a title, an optional subtitle and label/value rows in Helvetica. Text is limited to WinAnsi
 * (Latin-1); anything outside it is replaced, so the file always opens. Content that does not fit
 * one A4 page flows onto further pages; every page repeats the heading and carries the footer and
 * a page number.
 */

import { missingText } from "@/lib/display/missing";

export type PdfLine = { label: string; value: string };
export type PdfPage = { heading: string; subheading?: string; lines: PdfLine[]; footer?: string; sections?: Array<{ title: string; lines: PdfLine[] }> };

const WIDTH = 595; // A4 in points
const HEIGHT = 842;
const MARGIN = 56;
/** Value column: 11 pt Helvetica averages ~5.5 pt a glyph across the 313 pt column. */
const VALUE_CHARS = 56;
/** Label column: 10 pt across the 160 pt column. */
const LABEL_CHARS = 30;
const FOOTER_CHARS = 100;
const ROW_STEP = 14;
const ROW_GAP = 8;

/** Collapse control characters and newlines to single spaces so nothing renders as "?". */
function normalise(text: string): string {
  return String(text ?? "").replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/ {2,}/g, " ").trim();
}

/** WinAnsi only, with PDF string escapes. */
export function pdfText(text: string): string {
  const latin = normalise(text)
    .replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/₹\s?/g, "Rs ").replace(/€\s?/g, "EUR ")
    .replace(/…/g, "...").replace(/[·•]/g, "-").replace(/[   ]/g, " ")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
  return latin.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

/** Word-wrap to `max` characters; a word longer than a line (an email, a URL) is hard-split. */
export function wrap(text: string, max: number): string[] {
  const words = normalise(text).split(/\s+/).filter(Boolean).flatMap((word) => {
    const parts: string[] = [];
    for (let index = 0; index < word.length; index += max) parts.push(word.slice(index, index + max));
    return parts;
  });
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (current && current.length + 1 + word.length > max) { lines.push(current); current = word; } else current = current ? `${current} ${word}` : word;
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

type Op = string;

export function renderPdf(page: PdfPage): Uint8Array {
  const footerLines = page.footer ? wrap(page.footer, FOOTER_CHARS) : [];
  /** Lowest baseline body text may use: above the footer rule and the page number. */
  const floor = MARGIN + 28 + footerLines.length * 11;
  const pages: Op[][] = [];
  let ops: Op[] = [];
  let y = 0;

  const text = (x: number, size: number, font: "F1" | "F2", value: string, grey = false) => {
    ops.push(`BT ${grey ? "0.4 0.42 0.47 rg" : "0.06 0.09 0.16 rg"} /${font} ${size} Tf ${x} ${y} Td (${pdfText(value)}) Tj ET`);
  };
  const startPage = () => {
    ops = [];
    pages.push(ops);
    y = HEIGHT - MARGIN;
    ops.push(`0.16 0.47 0.84 rg ${MARGIN} ${y - 4} 6 34 re f`);
    text(MARGIN + 16, 20, "F2", page.heading);
    y -= 22;
    if (page.subheading) text(MARGIN + 16, 11, "F1", page.subheading, true);
    y -= 30;
    ops.push(`0.86 0.88 0.91 RG 0.8 w ${MARGIN} ${y + 10} m ${WIDTH - MARGIN} ${y + 10} l S`);
  };
  /** Start a new page when `height` points no longer fit above the footer. */
  const ensure = (height: number) => { if (y - height < floor) startPage(); };

  const rows = (lines: PdfLine[]) => {
    for (const line of lines) {
      const values = wrap(line.value || missingText(), VALUE_CHARS);
      const labels = wrap(line.label, LABEL_CHARS);
      const count = Math.max(values.length, labels.length);
      // A row is kept together on one page (break-inside: avoid).
      ensure((count - 1) * ROW_STEP);
      for (let index = 0; index < count; index += 1) {
        if (index) y -= ROW_STEP;
        // Only a row taller than a whole page continues on the next one.
        if (y < floor) startPage();
        if (labels[index]) text(MARGIN, 10, "F1", labels[index], true);
        if (values[index]) text(MARGIN + 170, 11, "F1", values[index]);
      }
      y -= ROW_STEP + ROW_GAP;
    }
  };

  startPage();
  rows(page.lines);
  for (const section of page.sections ?? []) {
    // Keep a section title with at least its first row.
    ensure(8 + 20 + ROW_STEP);
    y -= 8;
    text(MARGIN, 12, "F2", section.title);
    y -= 20;
    rows(section.lines);
  }

  const total = pages.length;
  pages.forEach((pageOps, index) => {
    ops = pageOps;
    y = MARGIN + footerLines.length * 11;
    ops.push(`0.86 0.88 0.91 RG 0.8 w ${MARGIN} ${y + 16} m ${WIDTH - MARGIN} ${y + 16} l S`);
    for (const part of footerLines) { text(MARGIN, 8, "F1", part, true); y -= 11; }
    if (total > 1) { y = MARGIN - 14; text(WIDTH - MARGIN - 60, 8, "F1", `Page ${index + 1} of ${total}`, true); }
  });

  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${5 + index * 2} 0 R`).join(" ")}] /Count ${total} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];
  pages.forEach((pageOps, index) => {
    const content = pageOps.join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + index * 2} 0 R >>`);
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  // Every character is a single byte (pdfText guarantees WinAnsi), so string length is byte length.
  let body = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = new Uint8Array(body.length);
  for (let index = 0; index < body.length; index += 1) bytes[index] = body.charCodeAt(index) & 0xff;
  return bytes;
}
