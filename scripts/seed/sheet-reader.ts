/**
 * Reads the seed workbooks into typed, validated records.
 *
 *  - `readMasterSheet(path)`: the consolidated master sheet (header row, description row, data rows), one Zod schema per tab,
 *    errors reported as tab / row / column. This is the single input of `seed:from-sheet` and of the volume "workbook" section.
 *  - `readSourceTab(tab, dir)`: one tab's rows straight from the original workbooks in internal-docs/sheets (used by `seed:sheet:build`).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as XLSX from "xlsx";
import { rowSchema, TABS, type Col, type Row, type Tab } from "./sheet-schema";

export const SHEETS_DIR = "internal-docs/sheets";
export const MASTER_FILE = "Nucleus_Seed_Master.xlsx";
export const SOURCE_FILES = {
  dataset: "Nucleus_HRMS_Demo_Dataset_v1_1.xlsx",
  build: "Nucleus_HR_Demo_Points_Build_Sheet_v1_0.xlsx",
  process: "Nucleus_Process_Flows_and_Process_Maps_v1.0.xlsx",
} as const;

export type SheetError = { tab: string; row: number; column: string; message: string };
export type MasterData = { tabs: Record<string, Row[]>; errors: SheetError[]; counts: Record<string, number> };

const pad = (n: number) => String(n).padStart(2, "0");
const NULLISH = /^(none|n\/a|na|-|—|not applicable)$/i;

function isoOf(d: Date): string {
  const shifted = new Date(d.getTime() + 12 * 3600_000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/** Normalises one cell for a column type; returns `undefined` when it cannot be read as that type (the schema then reports it). */
export function normaliseCell(value: unknown, type: Col["type"]): string | number | null | undefined {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return type === "d" ? isoOf(value) : isoOf(value);
  if (typeof value === "string") {
    const v = value.trim();
    if (v === "" || NULLISH.test(v)) return null;
    switch (type) {
      case "i": case "n": { const n = Number(v.replace(/,/g, "")); return Number.isFinite(n) ? n : v; }
      case "d": return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : v;
      case "y": return /^y/i.test(v) ? "Y" : /^n/i.test(v) ? "N" : v;
      case "h": { const m = /^(\d{1,2}):(\d{2})/.exec(v); return m ? `${pad(Number(m[1]))}:${m[2]}` : v; }
      default: return v;
    }
  }
  if (typeof value === "number") {
    if (type === "h" && value >= 0 && value < 1) { const mins = Math.round(value * 1440); return `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`; }
    if (type === "t") return String(value);
    if (type === "y") return value ? "Y" : "N";
    return value;
  }
  if (typeof value === "boolean") return type === "y" ? (value ? "Y" : "N") : String(value);
  return undefined;
}

function sheetRows(book: XLSX.WorkBook, name: string): unknown[][] {
  const ws = book.Sheets[name];
  if (!ws) throw new Error(`Sheet ${name} not found.`);
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
}

const open = (path: string) => XLSX.readFile(path, { cellDates: true });

/** Rows of one tab from the original workbooks (header names mapped through each column's `src`). */
export function readSourceTab(tab: Tab, dir = SHEETS_DIR): Row[] {
  if (!tab.source) return [];
  const book = open(join(dir, SOURCE_FILES[tab.source.file]));
  const rows = sheetRows(book, tab.source.sheet);
  const header = (rows[0] ?? []).map((h) => String(h ?? "").replace(/\s+/g, " ").trim());
  const idx = tab.cols.map((c) => (c.src ? header.indexOf(c.src) : -1));
  const out: Row[] = [];
  for (const raw of rows.slice(1)) {
    const filled = raw.filter((c) => c !== null && String(c).trim() !== "").length;
    // Footnotes and blank separators: a data row has its key cell and at least a second filled cell.
    const keyName = tab.key.find((k) => k !== "company");
    const keyIdx = tab.cols.findIndex((c) => c.name === keyName);
    const keyCell = keyIdx >= 0 && idx[keyIdx]! >= 0 ? raw[idx[keyIdx]!] : null;
    if (filled < 2 || keyCell === null || (typeof keyCell === "string" && keyCell.trim().length > 60)) continue;
    const row: Row = {};
    tab.cols.forEach((c, i) => {
      const cell = idx[i]! >= 0 ? normaliseCell(raw[idx[i]!], c.type) : null;
      row[c.name] = cell === undefined ? null : cell;
    });
    out.push(row);
  }
  return out;
}

/** Reads and validates the master sheet. Every problem is returned as { tab, row (sheet row number), column, message }. */
export function readMasterSheet(path: string): MasterData {
  if (!existsSync(path)) throw new Error(`Master sheet not found: ${path} (build it with npm run seed:sheet:build).`);
  const book = open(path);
  const tabs: Record<string, Row[]> = {};
  const errors: SheetError[] = [];
  for (const tab of TABS) {
    if (!book.SheetNames.includes(tab.name)) { errors.push({ tab: tab.name, row: 0, column: "-", message: "tab is missing" }); tabs[tab.name] = []; continue; }
    const rows = sheetRows(book, tab.name);
    const header = (rows[0] ?? []).map((h) => String(h ?? "").trim());
    for (const c of tab.cols) if (!header.includes(c.name)) errors.push({ tab: tab.name, row: 1, column: c.name, message: "column header is missing" });
    const schema = rowSchema(tab);
    const seen = new Set<string>();
    const parsed: Row[] = [];
    rows.slice(2).forEach((raw, i) => {
      const sheetRow = i + 3;
      if (raw.every((c) => c === null || String(c).trim() === "")) return;
      const candidate: Row = {};
      for (const c of tab.cols) {
        const at = header.indexOf(c.name);
        const cell = at >= 0 ? normaliseCell(raw[at], c.type) : null;
        candidate[c.name] = cell === undefined ? String(raw[at]) : cell;
      }
      const result = schema.safeParse(candidate);
      if (!result.success) {
        for (const issue of result.error.issues) errors.push({ tab: tab.name, row: sheetRow, column: String(issue.path[0] ?? "-"), message: issue.message === "Required" || issue.message.startsWith("Expected") ? `${issue.message} (${issue.code})` : issue.message });
        return;
      }
      const key = tab.key.map((k) => String(result.data[k])).join("|");
      if (seen.has(key)) { errors.push({ tab: tab.name, row: sheetRow, column: tab.key.join("+"), message: `duplicate natural key ${key}` }); return; }
      seen.add(key);
      parsed.push(result.data as Row);
    });
    tabs[tab.name] = parsed;
  }
  const counts = Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, v.length]));
  return { tabs, errors: [...errors, ...crossChecks(tabs)], counts };
}

/** Referential checks between tabs, per company (a code must exist in its master tab for the same company). */
function crossChecks(t: Record<string, Row[]>): SheetError[] {
  const errors: SheetError[] = [];
  const companies = new Set((t["00_companies"] ?? []).map((r) => String(r.slug)));
  for (const [tab, rows] of Object.entries(t)) {
    if (tab === "00_companies") continue;
    rows.forEach((r, i) => { if (!companies.has(String(r.company))) errors.push({ tab, row: i + 3, column: "company", message: `unknown company ${String(r.company)} (add it to 00_companies)` }); });
  }
  const codes = (tab: string, col = "code") => new Set((t[tab] ?? []).map((r) => `${String(r.company)}|${String(r[col])}`));
  const entities = codes("01_legal_entities"), locations = codes("02_locations"), units = codes("03_org_units"), designations = codes("04_designations");
  const classes = codes("05_worker_classes"), shifts = codes("06_shifts"), archetypes = codes("11_employee_archetypes");
  const ref = (tab: string, col: string, set: Set<string>, optional = false) => (t[tab] ?? []).forEach((r, i) => {
    const v = r[col];
    if ((v === null || v === undefined) && optional) return;
    if (!set.has(`${String(r.company)}|${String(v)}`)) errors.push({ tab, row: i + 3, column: col, message: `unknown code ${String(v)} for company ${String(r.company)}` });
  });
  ref("02_locations", "entity", entities); ref("03_org_units", "parent", units, true); ref("03_org_units", "primary_location", locations, true);
  ref("09_sanctioned_manpower", "org_unit", units); ref("09_sanctioned_manpower", "designation", designations); ref("09_sanctioned_manpower", "location", locations);
  ref("10_positions", "org_unit", units); ref("10_positions", "location", locations);
  ref("11_employee_archetypes", "entity", entities); ref("11_employee_archetypes", "location", locations); ref("11_employee_archetypes", "org_unit", units);
  ref("11_employee_archetypes", "designation", designations); ref("11_employee_archetypes", "worker_class", classes); ref("11_employee_archetypes", "default_shift", shifts, true);
  ref("16_statutory_calendar", "entity", entities); ref("17_statutory_forms", "entity", entities);
  for (const tab of ["21_loans", "23_gate_passes", "24_overtime", "25_compoff", "26_leave_requests", "27_exit_clearance", "28_regularisations", "29_punch_events", "30_expected_attendance", "31_leave_ledger", "32_shift_roster", "33_attendance_exceptions"]) ref(tab, "employee", archetypes);
  ref("34_vendors", "site", locations); ref("35_contractor_invoices", "vendor", codes("34_vendors"));
  ref("22_loan_guarantors", "guarantor", archetypes); ref("22_loan_guarantors", "loan", codes("21_loans"));
  return errors;
}

/** The records of one company only (the shape every loader step consumes). */
export function sliceFor(data: MasterData, slug: string): MasterData {
  const tabs = Object.fromEntries(Object.entries(data.tabs).map(([k, v]) => [k, k === "00_companies" ? v.filter((r) => r.slug === slug) : v.filter((r) => r.company === slug)]));
  return { tabs, errors: [], counts: Object.fromEntries(Object.entries(tabs).map(([k, v]) => [k, v.length])) };
}

/** Typed accessor for the volume-settings tab. */
export function settingsOf(data: MasterData): Record<string, string> {
  return Object.fromEntries((data.tabs["19_volume_settings"] ?? []).map((r) => [String(r.key), String(r.value)]));
}
