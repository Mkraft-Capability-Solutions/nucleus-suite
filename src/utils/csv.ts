/** Quote RFC 4180 cells and neutralize spreadsheet formula prefixes in user-entered text. */
export function csvCell(value: unknown): string {
  const text = String(value ?? "");
  const safe = /^[\s]*[=+@-]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}
export function csvRows(rows: unknown[][]): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

/** A parsed delimited file: the header row and each data row keyed by header. */
export type ParsedCsv = { headers: string[]; rows: Array<Record<string, string>> };

/**
 * Parse RFC 4180 CSV text (quoted cells, escaped quotes, CRLF/LF, embedded newlines and
 * delimiters, UTF-8 BOM). The first non-empty row is the header; blank rows are skipped.
 */
export function parseCsv(text: string, delimiter = ","): ParsedCsv {
  const source = text.startsWith("﻿") ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') { cell += '"'; index += 1; } else quoted = false;
      } else cell += char;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) { record.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      record.push(cell); records.push(record); record = []; cell = "";
    } else cell += char;
  }
  if (cell !== "" || record.length > 0) { record.push(cell); records.push(record); }
  const nonEmpty = records.filter((row) => row.some((value) => value.trim() !== ""));
  const [head, ...body] = nonEmpty;
  if (!head) return { headers: [], rows: [] };
  const headers = head.map((value) => value.trim());
  const rows = body.map((values) => Object.fromEntries(headers.map((header, position) => [header, (values[position] ?? "").trim()])));
  return { headers, rows };
}
