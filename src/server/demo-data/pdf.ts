/**
 * Minimal single-page PDF writer (PDF 1.4, Helvetica, text only). No dependency: the repository ships no PDF
 * library. Output is a valid, small file suitable for demo documents; every page carries a DEMO stamp.
 */
export type PdfLine = { text: string; size?: number; bold?: boolean };

/** Hard cap so a generated demo document never grows past a small file. */
export const MAX_PDF_BYTES = 16_384;
const PAGE = { width: 595, height: 842, margin: 56, lineGap: 1.45 } as const;

function ascii(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[–—]/g, "-").replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1");
}

export function renderPdf(title: string, lines: readonly PdfLine[], stamp = "DEMO"): Buffer {
  const ops: string[] = [];
  let y = PAGE.height - PAGE.margin;
  const write = (line: PdfLine) => {
    const size = line.size ?? 11;
    y -= size * PAGE.lineGap;
    if (y < PAGE.margin) return;
    ops.push(`BT /${line.bold ? "F2" : "F1"} ${size} Tf ${PAGE.margin} ${y.toFixed(1)} Td (${ascii(line.text).slice(0, 110)}) Tj ET`);
  };
  write({ text: title, size: 16, bold: true });
  write({ text: "" });
  lines.forEach(write);
  // Diagonal light-grey stamp across the page.
  ops.push(`q 0.85 g BT /F2 96 Tf 0.7071 0.7071 -0.7071 0.7071 170 260 Tm (${ascii(stamp)}) Tj ET Q`);
  const content = ops.join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
    `<< /Title (${ascii(title)}) /Producer (demo-data) >>`,
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(body, "latin1")); body += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(body, "latin1");
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const bytes = Buffer.from(body, "latin1");
  if (bytes.length > MAX_PDF_BYTES) throw new Error(`Generated PDF exceeds ${MAX_PDF_BYTES} bytes`);
  return bytes;
}
