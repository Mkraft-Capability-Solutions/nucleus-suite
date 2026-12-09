import { opaqueTokenRgb } from "@/lib/token-color";
/**
 * A small PDF composer for company-branded documents (payslips, letters): A4 pages, Helvetica text with real
 * glyph metrics (wrapping and right alignment), filled rectangles, rules and embedded raster logos. Pure and
 * dependency-free: image bytes arrive already deflated (see `src/server/documents/logo-image.ts`).
 * Coordinates are in points from the TOP-LEFT of the page; text is limited to WinAnsi (Latin-1).
 */

export const PAGE_WIDTH = 595;
export const PAGE_HEIGHT = 842;

export type Rgb = readonly [number, number, number];
/** Raster image: `rgb` and optional `alpha` are Flate-compressed 8-bit samples (width x height each). */
export type PdfImage = { width: number; height: number; rgb: Uint8Array; alpha?: Uint8Array };
export type FontKey = "regular" | "bold";

/** PDF cannot read CSS variables: colours come from the typed design tokens (default theme, light/paper mode). */
export const PDF_DEFAULT_ACCENT: Rgb = [...opaqueTokenRgb("accent-default")];
export const PDF_INK: Rgb = [...opaqueTokenRgb("text-primary")];
export const PDF_MUTED: Rgb = [...opaqueTokenRgb("text-secondary")];
export const PDF_RULE: Rgb = [...opaqueTokenRgb("border-default")];

/** Helvetica advance widths for U+0020..U+007E in 1/1000 em. */
const HELVETICA = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const HELVETICA_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
export const GLYPH_TABLE_LENGTH = HELVETICA.length;
export const GLYPH_TABLE_LENGTH_BOLD = HELVETICA_BOLD.length;

/** WinAnsi only, with PDF string escapes. */
export function pdfSafe(text: string): string {
  const latin = String(text ?? "")
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/[–—]/g, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/₹\s?/g, "Rs ").replace(/€\s?/g, "EUR ").replace(/…/g, "...").replace(/[·•]/g, "-")
    .replace(/[   ]/g, " ")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
  return latin.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function textWidth(text: string, size: number, font: FontKey = "regular"): number {
  const table = font === "bold" ? HELVETICA_BOLD : HELVETICA;
  let total = 0;
  for (const char of String(text ?? "")) {
    const code = char.codePointAt(0) ?? 0;
    total += code >= 32 && code <= 126 ? (table[code - 32] ?? 556) : 556;
  }
  return (total * size) / 1000;
}

/** Word-wrap to `maxWidth` points; an over-long word is hard-split. */
export function wrapText(text: string, size: number, font: FontKey, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of String(text ?? "").split(/\r?\n/)) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(""); continue; }
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, font) <= maxWidth) { line = candidate; continue; }
      if (line) out.push(line);
      let rest = word;
      while (textWidth(rest, size, font) > maxWidth && rest.length > 1) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), size, font) > maxWidth) cut -= 1;
        out.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

const num = (value: number) => (Math.round(value * 100) / 100).toString();
const color = (rgb: Rgb) => `${num(rgb[0])} ${num(rgb[1])} ${num(rgb[2])}`;

export function mixWithWhite(rgb: Rgb, amount: number): Rgb {
  return [1 - (1 - rgb[0]) * amount, 1 - (1 - rgb[1]) * amount, 1 - (1 - rgb[2]) * amount];
}

/** "#1A5FB4" -> [r, g, b] in 0..1, or null when not a 6-digit hex. */
export function parseHexColor(value: unknown): Rgb | null {
  const match = typeof value === "string" ? /^#?([0-9a-f]{6})$/i.exec(value.trim()) : null;
  if (!match) return null;
  const n = parseInt(match[1] as string, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class PdfComposer {
  private pages: string[][] = [];
  private images: PdfImage[] = [];
  private ops: string[] = [];

  constructor(private readonly onNewPage?: (composer: PdfComposer, pageNumber: number) => number) {}

  get pageCount(): number { return this.pages.length; }

  /** Starts a page; returns the y (from top) where body content may begin. */
  addPage(): number {
    this.ops = [];
    this.pages.push(this.ops);
    return this.onNewPage ? this.onNewPage(this, this.pages.length) : 0;
  }

  /** Runs `draw` against an earlier page (for footers that need the final page count). */
  onPage(index: number, draw: () => void): void {
    const saved = this.ops;
    this.ops = this.pages[index] ?? saved;
    draw();
    this.ops = saved;
  }

  rect(x: number, y: number, width: number, height: number, fill: Rgb): void {
    this.ops.push(`${color(fill)} rg ${num(x)} ${num(PAGE_HEIGHT - y - height)} ${num(width)} ${num(height)} re f`);
  }

  box(x: number, y: number, width: number, height: number, stroke: Rgb, lineWidth = 0.6): void {
    this.ops.push(`${color(stroke)} RG ${num(lineWidth)} w ${num(x)} ${num(PAGE_HEIGHT - y - height)} ${num(width)} ${num(height)} re S`);
  }

  line(x1: number, y1: number, x2: number, y2: number, stroke: Rgb, lineWidth = 0.6): void {
    this.ops.push(`${color(stroke)} RG ${num(lineWidth)} w ${num(x1)} ${num(PAGE_HEIGHT - y1)} m ${num(x2)} ${num(PAGE_HEIGHT - y2)} l S`);
  }

  /** `y` is the text baseline. `align` anchors x as left edge, right edge or centre. */
  text(x: number, y: number, value: string, opts: { size?: number; font?: FontKey; fill?: Rgb; align?: "left" | "right" | "center" } = {}): void {
    const size = opts.size ?? 10;
    const font = opts.font ?? "regular";
    const width = textWidth(value, size, font);
    const left = opts.align === "right" ? x - width : opts.align === "center" ? x - width / 2 : x;
    this.ops.push(`BT ${color(opts.fill ?? PDF_INK)} rg /${font === "bold" ? "F2" : "F1"} ${num(size)} Tf ${num(left)} ${num(PAGE_HEIGHT - y)} Td (${pdfSafe(value)}) Tj ET`);
  }

  /** Draws wrapped lines top-down; returns the y after the last line. */
  paragraph(x: number, y: number, value: string, maxWidth: number, opts: { size?: number; font?: FontKey; fill?: Rgb; leading?: number } = {}): number {
    const size = opts.size ?? 10;
    const leading = opts.leading ?? size * 1.4;
    let cursor = y;
    for (const line of wrapText(value, size, opts.font ?? "regular", maxWidth)) {
      this.text(x, cursor + size, line, opts);
      cursor += leading;
    }
    return cursor;
  }

  /** Draws an image scaled to fit the box, anchored left/top; returns the drawn size. */
  image(image: PdfImage, x: number, y: number, maxWidth: number, maxHeight: number): { width: number; height: number } {
    let index = this.images.indexOf(image);
    if (index < 0) { this.images.push(image); index = this.images.length - 1; }
    const scale = Math.min(maxWidth / image.width, maxHeight / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    this.ops.push(`q ${num(width)} 0 0 ${num(height)} ${num(x)} ${num(PAGE_HEIGHT - y - height)} cm /Im${index} Do Q`);
    return { width, height };
  }

  render(): Uint8Array {
    const chunks: Buffer[] = [];
    const offsets: number[] = [];
    let size = 0;
    const push = (buffer: Buffer) => { chunks.push(buffer); size += buffer.length; };
    const object = (id: number, body: Buffer | string) => {
      offsets[id] = size;
      push(Buffer.from(`${id} 0 obj\n`, "latin1"));
      push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
      push(Buffer.from("\nendobj\n", "latin1"));
    };
    const stream = (dict: string, data: Uint8Array) => Buffer.concat([Buffer.from(`<< ${dict} /Length ${data.length} >>\nstream\n`, "latin1"), Buffer.from(data), Buffer.from("\nendstream", "latin1")]);

    push(Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "latin1"));
    // 1 catalog, 2 pages, 3-4 fonts, then per image (image [+ smask]), then per page (page, content).
    let next = 5;
    const imageRefs = this.images.map((image) => {
      const id = next; next += 1;
      const mask = image.alpha ? next++ : null;
      return { id, mask, image };
    });
    const pageIds = this.pages.map(() => { const id = next; next += 2; return id; });

    object(1, "<< /Type /Catalog /Pages 2 0 R >>");
    object(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
    object(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    object(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    for (const { id, mask, image } of imageRefs) {
      object(id, stream(`/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${mask ? ` /SMask ${mask} 0 R` : ""}`, image.rgb));
      if (mask && image.alpha) object(mask, stream(`/Type /XObject /Subtype /Image /Width ${image.width} /Height ${image.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, image.alpha));
    }
    const xobjects = imageRefs.length ? ` /XObject << ${imageRefs.map((ref, index) => `/Im${index} ${ref.id} 0 R`).join(" ")} >>` : "";
    this.pages.forEach((ops, index) => {
      const id = pageIds[index] as number;
      object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjects} >> /Contents ${id + 1} 0 R >>`);
      object(id + 1, stream("", Buffer.from(ops.join("\n"), "latin1")));
    });
    const xref = size;
    const count = next;
    let table = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (let id = 1; id < count; id += 1) table += `${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`;
    push(Buffer.from(`${table}trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, "latin1"));
    return new Uint8Array(Buffer.concat(chunks));
  }
}
