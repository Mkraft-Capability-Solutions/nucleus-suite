import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ocrAssetPlan } from "../../../scripts/ocr/copy-ocr-assets.mjs";

const worker = vi.hoisted(() => ({
  setParameters: vi.fn(async () => ({})),
  recognize: vi.fn(async () => ({ data: { text: "ANANYA KRISHNAN\nSenior HR Business Partner" } })),
  terminate: vi.fn(async () => ({})),
}));
const createWorker = vi.hoisted(() => vi.fn(async () => worker));
vi.mock("tesseract.js", () => ({ createWorker, OEM: { LSTM_ONLY: 1 }, PSM: { AUTO: "3" } }));

import { OCR_ASSETS, readResumeFile, resumeFileKind } from "./fileText";

describe("resume OCR runtime", () => {
  beforeEach(() => vi.clearAllMocks());

  it("loads the worker, core and language data from this site, with a script-URL worker (no blob:)", async () => {
    const image = new File([new Uint8Array([137, 80, 78, 71])], "scan.png", { type: "image/png" });
    const result = await readResumeFile(image);
    expect(result).toEqual({ ok: true, text: "ANANYA KRISHNAN\nSenior HR Business Partner", kind: "image", ocr: true });
    expect(createWorker).toHaveBeenCalledWith("eng", 1, { workerPath: "/ocr/worker.min.js", corePath: "/ocr/core", langPath: "/ocr/lang", workerBlobURL: false });
    for (const url of Object.values(OCR_ASSETS)) expect(url).toMatch(/^\/(?!\/)/);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("segments the page automatically so a resume's name heading and columns are read", async () => {
    const image = new File([new Uint8Array([255, 216, 255])], "photo.jpg", { type: "image/jpeg" });
    await readResumeFile(image);
    expect(worker.setParameters).toHaveBeenCalledWith({ tessedit_pageseg_mode: "3" });
    expect(worker.recognize).toHaveBeenCalledWith(image, { rotateAuto: true });
  });

  it("reports an OCR failure as unreadable and still stops the worker", async () => {
    worker.recognize.mockRejectedValueOnce(new Error("bad image"));
    const result = await readResumeFile(new File([new Uint8Array([1])], "broken.png", { type: "image/png" }));
    expect(result).toEqual({ ok: false, reason: "failed", kind: "image" });
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("copies every file the runtime URLs point at into public/ocr (scripts/ocr/copy-ocr-assets.mjs)", () => {
    const plan = ocrAssetPlan();
    const served = plan.map((item: { to: string }) => `/ocr/${item.to}`);
    expect(served).toContain(OCR_ASSETS.workerPath);
    expect(served).toContain(`${OCR_ASSETS.langPath}/eng.traineddata.gz`);
    // tesseract.js picks one LSTM core build by WebAssembly support; all three must be served.
    for (const build of ["tesseract-core-relaxedsimd-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"]) expect(served).toContain(`${OCR_ASSETS.corePath}/${build}`);
    for (const item of plan as Array<{ from: string }>) expect(fs.existsSync(item.from), path.basename(item.from)).toBe(true);
  });
});

describe("resumeFileKind", () => {
  it("classifies resume files by type and extension", () => {
    expect(resumeFileKind({ name: "cv.PDF", type: "" })).toBe("pdf");
    expect(resumeFileKind({ name: "cv.docx", type: "" })).toBe("docx");
    expect(resumeFileKind({ name: "cv.doc", type: "application/msword" })).toBe("doc");
    expect(resumeFileKind({ name: "scan", type: "image/webp" })).toBe("image");
    expect(resumeFileKind({ name: "cv.txt", type: "" })).toBe("text");
    expect(resumeFileKind({ name: "cv.exe", type: "application/octet-stream" })).toBe("unsupported");
  });
});
