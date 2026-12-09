import { describe, expect, it } from "vitest";
import { readResumeFile } from "./fileText";
import { compoundFileStreams, wordBinaryText } from "./wordBinary";

// Synthetic Word 97 files built in memory: a version 3 compound file (512-byte sectors, 64-byte mini sectors) holding
// a WordDocument stream (FIB + text, above the 4096-byte cutoff, so in regular sectors) and a 1Table stream (CLX
// piece table, below the cutoff, so in the mini stream). Test data only; no real person.
const SECTOR = 512;
const MINI = 64;
const CUTOFF = 4096;
const END = 0xfffffffe;
const FREE = 0xffffffff;
const FAT_SECTOR = 0xfffffffd;

function compoundFile(streams: Record<string, Uint8Array>): Uint8Array {
  const sectors: Uint8Array[] = [new Uint8Array(SECTOR)]; // id 0 holds the FAT
  const fat: number[] = [FAT_SECTOR];
  const addChain = (data: Uint8Array): number => {
    const count = Math.max(1, Math.ceil(data.length / SECTOR));
    const start = sectors.length;
    for (let i = 0; i < count; i += 1) {
      const sector = new Uint8Array(SECTOR);
      sector.set(data.subarray(i * SECTOR, (i + 1) * SECTOR));
      sectors.push(sector);
      fat.push(i === count - 1 ? END : start + i + 1);
    }
    return start;
  };
  const entries: Array<{ name: string; type: number; start: number; size: number }> = [];
  const miniFat: number[] = [];
  let mini = new Uint8Array(0);
  for (const [name, data] of Object.entries(streams).filter(([, d]) => d.length < CUTOFF)) {
    const count = Math.max(1, Math.ceil(data.length / MINI));
    const start = miniFat.length;
    for (let i = 0; i < count; i += 1) miniFat.push(i === count - 1 ? END : start + i + 1);
    const grown = new Uint8Array(mini.length + count * MINI);
    grown.set(mini);
    grown.set(data, mini.length);
    mini = grown;
    entries.push({ name, type: 2, start, size: data.length });
  }
  const directoryId = addChain(new Uint8Array(SECTOR));
  const words = (values: readonly number[]) => { const out = new Uint8Array(Math.ceil(values.length / 128) * SECTOR).fill(0xff); const v = new DataView(out.buffer); values.forEach((value, i) => v.setUint32(i * 4, value, true)); return out; };
  const miniFatId = miniFat.length ? addChain(words(miniFat)) : END;
  const rootStart = mini.length ? addChain(mini) : END;
  for (const [name, data] of Object.entries(streams).filter(([, d]) => d.length >= CUTOFF)) entries.push({ name, type: 2, start: addChain(data), size: data.length });

  const directory = sectors[directoryId]!;
  const dv = new DataView(directory.buffer);
  [{ name: "Root Entry", type: 5, start: rootStart, size: mini.length }, ...entries].forEach((entry, index) => {
    const at = index * 128;
    [...entry.name].forEach((ch, i) => dv.setUint16(at + i * 2, ch.charCodeAt(0), true));
    dv.setUint16(at + 0x40, (entry.name.length + 1) * 2, true);
    directory[at + 0x42] = entry.type;
    dv.setUint32(at + 0x44, FREE, true);
    dv.setUint32(at + 0x48, FREE, true);
    dv.setUint32(at + 0x4c, index === 0 ? 1 : FREE, true);
    dv.setUint32(at + 0x74, entry.start, true);
    dv.setUint32(at + 0x78, entry.size, true);
  });
  sectors[0]!.set(words([...fat, ...Array.from({ length: 128 - fat.length }, () => FREE)]));

  const header = new Uint8Array(SECTOR);
  const hv = new DataView(header.buffer);
  header.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  hv.setUint16(0x18, 0x3e, true);
  hv.setUint16(0x1a, 3, true);
  hv.setUint16(0x1c, 0xfffe, true);
  hv.setUint16(0x1e, 9, true);
  hv.setUint16(0x20, 6, true);
  hv.setUint32(0x2c, 1, true);
  hv.setUint32(0x30, directoryId, true);
  hv.setUint32(0x38, CUTOFF, true);
  hv.setUint32(0x3c, miniFatId, true);
  hv.setUint32(0x40, miniFat.length ? 1 : 0, true);
  hv.setUint32(0x44, END, true);
  for (let i = 0; i < 109; i += 1) hv.setUint32(0x4c + i * 4, i === 0 ? 0 : FREE, true);
  const file = new Uint8Array(SECTOR * (sectors.length + 1));
  file.set(header);
  sectors.forEach((sector, i) => file.set(sector, (i + 1) * SECTOR));
  return file;
}

type Piece = { text: string; compressed: boolean };

/** WordDocument + 1Table streams for the given pieces (compressed pieces hold 8-bit Windows-1252 codes). */
function wordStreams(pieces: readonly Piece[], options: { ccpText?: number; encrypted?: boolean; prc?: boolean } = {}) {
  const word = new Uint8Array(4608);
  const v = new DataView(word.buffer);
  v.setUint16(0, 0xa5ec, true);
  v.setUint16(2, 0xc1, true);
  v.setUint16(0x0a, 0x0200 | (options.encrypted ? 0x0100 : 0), true);
  v.setUint16(0x20, 14, true); // csw
  v.setUint16(0x3e, 22, true); // cslw
  v.setUint32(0x4c, options.ccpText ?? pieces.reduce((n, piece) => n + piece.text.length, 0), true);
  v.setUint16(0x98, 93, true); // cbRgFcLcb
  let at = 0x800;
  const fcs = pieces.map((piece) => {
    const fc = piece.compressed ? (at * 2) | 0x40000000 : at;
    [...piece.text].forEach((ch, i) => (piece.compressed ? (word[at + i] = ch.charCodeAt(0)) : v.setUint16(at + i * 2, ch.charCodeAt(0), true)));
    at += piece.text.length * (piece.compressed ? 1 : 2);
    return fc;
  });
  const prc = options.prc ? [0x01, 0x02, 0x00, 0xaa, 0xbb] : [];
  const lcb = (pieces.length + 1) * 4 + pieces.length * 8;
  const table = new Uint8Array(prc.length + 5 + lcb);
  const t = new DataView(table.buffer);
  table.set(prc);
  table[prc.length] = 0x02;
  t.setUint32(prc.length + 1, lcb, true);
  const plc = prc.length + 5;
  let cp = 0;
  for (let i = 0; i <= pieces.length; i += 1) { t.setUint32(plc + i * 4, cp, true); cp += pieces[i]?.text.length ?? 0; }
  fcs.forEach((fc, i) => t.setUint32(plc + (pieces.length + 1) * 4 + i * 8 + 2, fc >>> 0, true));
  v.setUint32(0x1a2, 0, true); // fcClx
  v.setUint32(0x1a6, table.length, true); // lcbClx
  return { WordDocument: word, "1Table": table };
}

const toBuffer = (bytes: Uint8Array): ArrayBuffer => bytes.slice().buffer;

const PIECES: Piece[] = [
  { compressed: true, text: "MEERA IYER\rSenior HR Business Partner\u000bEmail: \u0013 HYPERLINK \"mailto:meera.iyer.test@example.com\" \u0014meera.iyer.test@example.com\u0015\rPAN\u0007ABCDE1234F\u0007\u0007\rApr 2020 \u0096 Present\r" },
  { compressed: false, text: "Languages: हिन्दी, 日本語\rself\u001fmade co\u001eop\u0001\u0081\r" },
];
const EXPECTED = "MEERA IYER\nSenior HR Business Partner\nEmail: meera.iyer.test@example.com\nPAN\nABCDE1234F\n\n\nApr 2020 – Present\nLanguages: हिन्दी, 日本語\nselfmade co-op\n";

describe("compoundFileStreams", () => {
  it("reads streams from regular sectors and from the mini stream", () => {
    const streams = wordStreams(PIECES);
    const read = compoundFileStreams(compoundFile(streams));
    expect(read?.get("WordDocument")).toEqual(streams.WordDocument);
    expect(read?.get("1Table")).toEqual(streams["1Table"]);
  });

  it("returns null for bytes that are not a compound file", () => {
    expect(compoundFileStreams(new TextEncoder().encode("{\\rtf1 not a compound file}".padEnd(600, " ")))).toBeNull();
  });
});

describe("wordBinaryText", () => {
  it("joins 8-bit and Unicode pieces, keeps field results, drops field codes and Word's control marks", () => {
    expect(wordBinaryText(toBuffer(compoundFile(wordStreams(PIECES, { prc: true }))))).toBe(EXPECTED);
  });

  it("stops at the end of the main document (footnotes and headers follow it)", () => {
    const pieces: Piece[] = [{ compressed: true, text: "Body text\rFootnote text\r" }];
    expect(wordBinaryText(toBuffer(compoundFile(wordStreams(pieces, { ccpText: 10 }))))).toBe("Body text\n");
  });

  it("returns an empty string for encrypted, truncated and non-Word files", () => {
    const full = compoundFile(wordStreams(PIECES, { encrypted: true }));
    expect(wordBinaryText(toBuffer(full))).toBe("");
    expect(wordBinaryText(toBuffer(compoundFile(wordStreams(PIECES)).subarray(0, 1536)))).toBe("");
    expect(wordBinaryText(toBuffer(compoundFile({ Other: new Uint8Array(5000) })))).toBe("");
    expect(wordBinaryText(toBuffer(new Uint8Array(2048)))).toBe("");
  });

  it("is what readResumeFile returns for a .doc, with nothing from the container", async () => {
    const file = new File([toBuffer(compoundFile(wordStreams(PIECES)))], "resume.doc", { type: "application/msword" });
    const result = await readResumeFile(file);
    expect(result).toMatchObject({ ok: true, kind: "doc", text: EXPECTED });
    expect(JSON.stringify(result)).not.toMatch(/Root Entry|WordDocument|1Table/);
  });
});
