/**
 * Read a resume file to plain text on the device (browser only). Heavy parsers are loaded on demand:
 * pdfjs-dist for PDF text, mammoth for .docx, tesseract.js OCR for images and scanned PDFs. Legacy
 * .doc is read through its piece table (wordBinary.ts); Word 6/95 and damaged files fall back to the
 * printable runs of the binary.
 *
 * The OCR runtime (worker, WebAssembly core, English model) is served by this site from /ocr, copied
 * there from node_modules by scripts/ocr/copy-ocr-assets.mjs: nothing is fetched from a third-party CDN,
 * so recognition works offline and under the CSP in next.config.mjs.
 */

import { wordBinaryText } from "./wordBinary";

export type ResumeFileKind = "pdf" | "docx" | "doc" | "text" | "image" | "unsupported";

export type ResumeFailureReason = "unsupported" | "empty" | "too_large" | "failed";

export type ResumeFileResult =
  | { ok: true; text: string; kind: ResumeFileKind; ocr: boolean }
  | { ok: false; reason: ResumeFailureReason; kind: ResumeFileKind };

/** Accept attribute for the resume file input. */
export const RESUME_ACCEPT = ".pdf,.doc,.docx,.txt,.md,.rtf,.png,.jpg,.jpeg,.webp,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/png,image/jpeg,image/webp";
/** Upper bound for a resume file read in the browser. */
export const RESUME_MAX_BYTES = 15 * 1024 * 1024;
/** Below this many characters a PDF is treated as scanned and sent through OCR. */
const PDF_TEXT_MIN_CHARS = 80;
/** Pages rendered for OCR of a scanned PDF. */
const OCR_MAX_PAGES = 4;
const OCR_SCALE = 2;
const OCR_LANG = "eng";
/** Same-origin OCR runtime (public/ocr). The worker is a plain script URL, not a blob: URL, so CSP worker-src 'self' allows it. */
export const OCR_ASSETS = { workerPath: "/ocr/worker.min.js", corePath: "/ocr/core", langPath: "/ocr/lang" } as const;

export function resumeFileKind(file: Pick<File, "name" | "type">): ResumeFileKind {
  const name = file.name.toLowerCase();
  if (file.type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (name.endsWith(".docx") || file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (name.endsWith(".doc") || file.type === "application/msword") return "doc";
  if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|bmp)$/.test(name)) return "image";
  if (file.type.startsWith("text/") || /\.(txt|md|csv|rtf)$/.test(name)) return "text";
  return "unsupported";
}

async function ocr(images: ReadonlyArray<Blob | HTMLCanvasElement>): Promise<string> {
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const worker = await createWorker(OCR_LANG, OEM.LSTM_ONLY, { ...OCR_ASSETS, workerBlobURL: false });
  try {
    // Automatic page segmentation: the library default (one uniform block) drops a resume's large name
    // heading and merges columns. rotateAuto straightens slightly skewed scans and phone photos.
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO });
    const parts: string[] = [];
    for (const image of images) parts.push((await worker.recognize(image, { rotateAuto: true })).data.text);
    return parts.join("\n");
  } finally {
    await worker.terminate();
  }
}

async function pdfText(data: ArrayBuffer): Promise<{ text: string; ocr: boolean }> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(data) });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      // Rebuild lines from the text items' vertical position so columns and headings stay apart.
      let lastY: number | null = null;
      let line = "";
      const lines: string[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        const y = item.transform[5] ?? 0;
        if (lastY !== null && Math.abs(y - lastY) > 2) { lines.push(line); line = ""; }
        line += line && !line.endsWith(" ") && item.str && !item.str.startsWith(" ") ? `  ${item.str}` : item.str;
        if (item.hasEOL) { lines.push(line); line = ""; }
        lastY = y;
      }
      if (line) lines.push(line);
      pages.push(lines.join("\n"));
    }
    const text = pages.join("\n");
    if (text.replace(/\s/g, "").length >= PDF_TEXT_MIN_CHARS) return { text, ocr: false };
    const canvases: HTMLCanvasElement[] = [];
    for (let n = 1; n <= Math.min(doc.numPages, OCR_MAX_PAGES); n += 1) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: OCR_SCALE });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      canvases.push(canvas);
    }
    return { text: await ocr(canvases), ocr: true };
  } finally {
    await task.destroy();
  }
}

/** Printable runs of a legacy Word binary (UTF-16LE text pieces first, then 8-bit). */
export function docBinaryText(data: ArrayBuffer): string {
  const utf16 = new TextDecoder("utf-16le", { fatal: false }).decode(data);
  const latin = new TextDecoder("windows-1252", { fatal: false }).decode(data);
  const runs = (source: string) => (source.match(/[\p{L}\p{N}\p{P}\p{Zs}\r\n\t@+]{6,}/gu) ?? []).filter((run) => /\p{L}{3,}/u.test(run));
  const pick = runs(utf16).join("\n").length > runs(latin).join("\n").length ? runs(utf16) : runs(latin);
  return pick.join("\n").replace(/\r/g, "\n");
}

export async function readResumeFile(file: File): Promise<ResumeFileResult> {
  const kind = resumeFileKind(file);
  if (kind === "unsupported") return { ok: false, reason: "unsupported", kind };
  if (file.size > RESUME_MAX_BYTES) return { ok: false, reason: "too_large", kind };
  try {
    let text = "";
    let usedOcr = false;
    if (kind === "text") text = await file.text();
    else if (kind === "image") { text = await ocr([file]); usedOcr = true; }
    else if (kind === "pdf") { const out = await pdfText(await file.arrayBuffer()); text = out.text; usedOcr = out.ocr; }
    else if (kind === "docx") {
      const mammoth = await import("mammoth");
      text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
    } else {
      const data = await file.arrayBuffer();
      text = wordBinaryText(data) || docBinaryText(data);
    }
    if (!text.trim()) return { ok: false, reason: "empty", kind };
    return { ok: true, text, kind, ocr: usedOcr };
  } catch {
    return { ok: false, reason: "failed", kind };
  }
}
