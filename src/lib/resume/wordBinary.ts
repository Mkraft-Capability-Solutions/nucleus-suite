/**
 * Text of a legacy Word 97–2003 (.doc) file, read the way Word stores it: the compound-file container (MS-CFB) is
 * walked to the WordDocument and table streams, and the main document text is assembled from the piece table
 * (MS-DOC CLX). Styles, font tables and container entry names therefore never reach the resume text. Returns ""
 * when the bytes are not a readable Word 97+ document (encrypted, Word 6/95, damaged); the caller then falls back
 * to pulling printable runs out of the file.
 */

const CFB_SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
/** Sector ids at or above this value are markers (DIFAT, FAT, end of chain, free), not data. */
const MAX_REGULAR_SECTOR = 0xfffffffa;
const HEADER_DIFAT_ENTRIES = 109;
const DIRECTORY_ENTRY_BYTES = 128;
const DIRECTORY_NAME_BYTES = 64;
const ENTRY_STREAM = 2;
const ENTRY_ROOT = 5;

const WORD_IDENT = 0xa5ec;
const FIB_ENCRYPTED = 0x0100;
const FIB_TABLE_1 = 0x0200;
/** Index of the fcClx/lcbClx pair in FibRgFcLcb97. */
const FC_LCB_CLX = 33;
/** FibRgLw97 index of ccpText, the length of the main document in characters. */
const LW_CCP_TEXT = 3;
const CLX_PRC = 0x01;
const CLX_PCDT = 0x02;
const PIECE_COMPRESSED = 0x40000000;
const PIECE_OFFSET_MASK = 0x3fffffff;

const FIELD_BEGIN = "\u0013";
const FIELD_SEPARATOR = "\u0014";
const FIELD_END = "\u0015";
/** Word's in-text marks: paragraph, cell/row, line, page, column, non-breaking and optional hyphens. */
const MARKS: Readonly<Record<string, string>> = {
  "\r": "\n", "\u0007": "\n", "\u000b": "\n", "\u000c": "\n", "\u000e": "\n", "\u001e": "-", "\u001f": "", " ": " ",
};

const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Streams of an MS-CFB compound file by name, or null when the bytes are not one. Throws RangeError when damaged. */
export function compoundFileStreams(bytes: Uint8Array): Map<string, Uint8Array> | null {
  if (bytes.length < 512 || CFB_SIGNATURE.some((value, i) => bytes[i] !== value)) return null;
  const view = viewOf(bytes);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const sectorSize = 2 ** view.getUint16(0x1e, true);
  const miniSectorSize = 2 ** view.getUint16(0x20, true);
  if (sectorSize !== 512 && sectorSize !== 4096) return null;
  const wordsPerSector = sectorSize / 4;
  const sectorOffset = (id: number) => (id + 1) * sectorSize;
  const sectorWords = (id: number): number[] => {
    const base = sectorOffset(id);
    if (base + sectorSize > bytes.length) throw new RangeError("Compound file sector lies outside the file");
    return Array.from({ length: wordsPerSector }, (_, i) => u32(base + i * 4));
  };
  // FAT sector ids: the first 109 sit in the header, the rest in a chain of DIFAT sectors (last word = next sector).
  const fatIds: number[] = [];
  for (let i = 0; i < HEADER_DIFAT_ENTRIES; i += 1) fatIds.push(u32(0x4c + i * 4));
  for (let id = u32(0x44), left = u32(0x48); id < MAX_REGULAR_SECTOR && left > 0; left -= 1) {
    const words = sectorWords(id);
    fatIds.push(...words.slice(0, -1));
    id = words[words.length - 1] ?? MAX_REGULAR_SECTOR;
  }
  const fat = fatIds.filter((id) => id < MAX_REGULAR_SECTOR).flatMap(sectorWords);
  // A chain can never be longer than its table, which also stops cyclic chains in damaged files.
  const chain = (start: number, table: readonly number[]): number[] => {
    const ids: number[] = [];
    for (let id = start; id < MAX_REGULAR_SECTOR && ids.length < table.length; id = table[id] ?? MAX_REGULAR_SECTOR) ids.push(id);
    return ids;
  };
  const gather = (ids: readonly number[], unit: number, source: Uint8Array, offsetOf: (id: number) => number, size: number) => {
    const out = new Uint8Array(size);
    let filled = 0;
    for (const id of ids) {
      const base = offsetOf(id);
      const take = Math.min(unit, size - filled, source.length - base);
      if (take <= 0) break;
      out.set(source.subarray(base, base + take), filled);
      filled += take;
    }
    return out.subarray(0, filled);
  };
  const regular = (start: number, size: number) => gather(chain(start, fat), sectorSize, bytes, sectorOffset, size);

  const directoryIds = chain(u32(0x30), fat);
  const directory = regular(u32(0x30), directoryIds.length * sectorSize);
  const dir = viewOf(directory);
  const entries: Array<{ name: string; type: number; start: number; size: number }> = [];
  for (let at = 0; at + DIRECTORY_ENTRY_BYTES <= directory.length; at += DIRECTORY_ENTRY_BYTES) {
    const type = directory[at + 0x42] ?? 0;
    if (type !== ENTRY_STREAM && type !== ENTRY_ROOT) continue;
    // The stored length counts the terminating null character.
    const nameBytes = Math.min(dir.getUint16(at + 0x40, true), DIRECTORY_NAME_BYTES);
    let name = "";
    for (let i = 0; i + 2 < nameBytes; i += 2) name += String.fromCharCode(dir.getUint16(at + i, true));
    entries.push({ name, type, start: dir.getUint32(at + 0x74, true), size: dir.getUint32(at + 0x78, true) });
  }
  const root = entries.find((entry) => entry.type === ENTRY_ROOT);
  const miniStream = root ? regular(root.start, root.size) : new Uint8Array(0);
  const miniFat = chain(u32(0x3c), fat).flatMap(sectorWords);
  const miniCutoff = u32(0x38);
  const streams = new Map<string, Uint8Array>();
  for (const entry of entries) {
    if (entry.type !== ENTRY_STREAM) continue;
    streams.set(entry.name, entry.size < miniCutoff
      ? gather(chain(entry.start, miniFat), miniSectorSize, miniStream, (id) => id * miniSectorSize, entry.size)
      : regular(entry.start, entry.size));
  }
  return streams;
}

/** Field codes dropped (their displayed results kept), Word's marks turned into line breaks, other C0/C1 controls removed. */
function plainText(raw: string): string {
  let out = "";
  const inCode: boolean[] = [];
  for (const ch of raw) {
    if (ch === FIELD_BEGIN) { inCode.push(true); continue; }
    if (ch === FIELD_SEPARATOR) { if (inCode.length > 0) inCode[inCode.length - 1] = false; continue; }
    if (ch === FIELD_END) { inCode.pop(); continue; }
    if (inCode.includes(true)) continue;
    const mark = MARKS[ch];
    if (mark !== undefined) out += mark;
    else if (ch === "\t" || ch === "\n" || (ch >= " " && (ch < "\u007f" || ch > "\u009f"))) out += ch;
  }
  return out;
}

/**
 * Compressed pieces hold Windows-1252 bytes (MS-DOC 2.4.1). Its 0x80–0x9F block is mapped here rather than through
 * TextDecoder, which some runtimes decode as ISO-8859-1 (C1 controls in place of quotes and dashes); 0 = unassigned.
 */
const WINDOWS_1252_HIGH = [
  0x20ac, 0, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0, 0x017d, 0,
  0, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0, 0x017e, 0x0178,
] as const;
const windows1252 = (bytes: Uint8Array): string => {
  let out = "";
  for (const byte of bytes) out += String.fromCharCode(byte >= 0x80 && byte < 0xa0 ? WINDOWS_1252_HIGH[byte - 0x80] || byte : byte);
  return out;
};
const UTF16LE = new TextDecoder("utf-16le");

/** Main-document text of a Word 97–2003 binary, or "" when the file cannot be read that way. */
export function wordBinaryText(data: ArrayBuffer): string {
  try {
    return readWordText(data);
  } catch (error) {
    // Out-of-range reads mean a damaged or truncated file: report "not readable" so the caller can fall back.
    if (error instanceof RangeError) return "";
    throw error;
  }
}

function readWordText(data: ArrayBuffer): string {
  const streams = compoundFileStreams(new Uint8Array(data));
  const word = streams?.get("WordDocument");
  if (!streams || !word || word.length < 0x24) return "";
  const fib = viewOf(word);
  if (fib.getUint16(0, true) !== WORD_IDENT) return "";
  const flags = fib.getUint16(0x0a, true);
  if (flags & FIB_ENCRYPTED) return "";
  const table = streams.get(flags & FIB_TABLE_1 ? "1Table" : "0Table");
  if (!table) return "";
  // FibBase (32 bytes) → csw + FibRgW → cslw + FibRgLw → cbRgFcLcb + FibRgFcLcb pairs.
  const longs = 0x20 + 2 + fib.getUint16(0x20, true) * 2;
  if (longs + 2 > word.length) return "";
  const cslw = fib.getUint16(longs, true);
  const pairs = longs + 2 + cslw * 4 + 2;
  const clx = pairs + FC_LCB_CLX * 8;
  if (cslw <= LW_CCP_TEXT || clx + 8 > word.length || fib.getUint16(pairs - 2, true) <= FC_LCB_CLX) return "";
  const ccpText = fib.getUint32(longs + 2 + LW_CCP_TEXT * 4, true);
  const fcClx = fib.getUint32(clx, true);
  const end = Math.min(table.length, fcClx + fib.getUint32(clx + 4, true));
  const tv = viewOf(table);
  let at = fcClx;
  while (at + 3 <= end && table[at] === CLX_PRC) at += 3 + tv.getUint16(at + 1, true);
  if (at + 5 > end || table[at] !== CLX_PCDT) return "";
  const lcb = tv.getUint32(at + 1, true);
  const plc = at + 5;
  const pieces = Math.floor((lcb - 4) / 12);
  if (pieces <= 0 || plc + lcb > table.length) return "";
  let text = "";
  for (let i = 0; i < pieces && text.length < ccpText; i += 1) {
    const length = Math.min(tv.getUint32(plc + (i + 1) * 4, true) - tv.getUint32(plc + i * 4, true), ccpText - text.length);
    if (length <= 0) continue;
    const fc = tv.getUint32(plc + (pieces + 1) * 4 + i * 8 + 2, true);
    const offset = fc & PIECE_OFFSET_MASK;
    text += fc & PIECE_COMPRESSED
      ? windows1252(word.subarray(offset >>> 1, (offset >>> 1) + length))
      : UTF16LE.decode(word.subarray(offset, offset + length * 2));
  }
  return plainText(text.slice(0, ccpText));
}
