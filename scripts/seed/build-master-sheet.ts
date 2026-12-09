/**
 * Generates internal-docs/sheets/Nucleus_Seed_Master.xlsx from the current source workbooks.
 *   npm run seed:sheet:build [-- --out <path>] [-- --sheets <dir>]
 * Tabs follow dependency order. Row 1 = column names (matching sheet-schema.ts), row 2 = description of each column, data from row 3.
 * The defaults of 19_volume_settings are read from the generator's own constants, so the sheet always reflects what the code does today.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import * as XLSX from "xlsx";
import { DEFAULT_ATTRITION_RATE } from "../demo/volume/people";
import { DEFAULT_PRESENCE_RATE } from "../demo/volume/attendance";
import { DEFAULT_SEED } from "../demo/volume/core";
import { DEFAULT_ATTRITION_QUARTERS, DEFAULT_HISTORY_MONTHS } from "../demo/seed-volume";
import { COMPANY_DEFAULTS } from "../../src/server/setup/seed-company";
import { MASTER_FILE, readSourceTab, SHEETS_DIR, SOURCE_FILES } from "./sheet-reader";
import { expandSoftware, expandSoftwareScenarios, type ProfileTabs } from "./profiles";
import { BFSI, LOGISTICS } from "./profiles-sectors";
import { TABS, type Row, type Tab } from "./sheet-schema";
import { COMPANY_LOGIN_DOMAINS, COMPANY_STANDARD_LOGINS } from "./company-domains";


const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const dir = flag("sheets") ?? SHEETS_DIR;
const out = flag("out") ?? join(dir, MASTER_FILE);

function sheetOf(file: keyof typeof SOURCE_FILES, name: string): unknown[][] {
  const book = XLSX.readFile(join(dir, SOURCE_FILES[file]), { cellDates: true });
  return XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name]!, { header: 1, raw: true, defval: null, blankrows: false });
}
const text = (v: unknown) => (v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim());

function scenarioRows(company: string): Row[] {
  const rows: Row[] = [];
  const map = sheetOf("dataset", "01_Scenario_Map");
  const counter = new Map<string, number>();
  for (const r of map.slice(1)) {
    const point = text(r[0]);
    if (!/^\d+$/.test(point)) continue;
    const n = (counter.get(point) ?? 0) + 1; counter.set(point, n);
    rows.push({ company, id: `P${point}-${n}`, kind: "scenario", point, title: text(r[1]), records: text(r[4]) || null, sheets: text(r[3]) || null });
  }
  const acc = sheetOf("build", "10_Acceptance_Tests");
  const head = acc.findIndex((r) => text(r[0]) === "Test ID");
  for (const r of acc.slice(head + 1)) if (/^T-\d+/.test(text(r[0]))) rows.push({ company, id: text(r[0]), kind: "acceptance", point: text(r[1]).replace(/^R-0*/, "") || null, title: text(r[2]), records: text(r[3]) || null, sheets: null });
  const cases = sheetOf("process", "19_Test_Cases");
  const chead = cases.findIndex((r) => text(r[0]) === "Case ID");
  for (const r of cases.slice(chead + 1)) {
    const id = text(r[0]);
    if (!id || id.startsWith("§") || text(r[2]) === "") continue;
    rows.push({ company, id, kind: "testcase", point: text(r[1]) || null, title: text(r[2]), records: text(r[3]) || null, sheets: null });
  }
  return rows;
}

function loanProductRows(company: string): Row[] {
  const byProduct = new Map<string, { name: string; multiple: number; tenure: number }>();
  const loans = readSourceTab(TABS.find((t) => t.name === "21_loans")!, dir);
  for (const l of loans) {
    const name = String(l.purpose ?? "Loan");
    const code = `LNP-${name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
    const cur = byProduct.get(code) ?? { name, multiple: 0, tenure: 0 };
    cur.multiple = Math.max(cur.multiple, Number(l.ceiling_multiple ?? 0)); cur.tenure = Math.max(cur.tenure, Number(l.tenure_months ?? 0));
    byProduct.set(code, cur);
  }
  return [...byProduct.entries()].map(([code, v]) => ({ company, code, name: v.name, ceiling_multiple: v.multiple || 4, max_tenure_months: v.tenure || 12 }));
}

function settingRows(company: string, headcount: number): Row[] {
  const employees = headcount;
  return [
    { key: "headcount", value: String(headcount), desc: "Employees the company is expected to have; the load stops with a warning when the database differs." },
    { key: "archetype_count", value: String(employees), desc: "Archetypes in 11_employee_archetypes (informational)." },
    { key: "history_months", value: String(DEFAULT_HISTORY_MONTHS), desc: "Calendar months of attendance, leave and payroll history." },
    { key: "attrition_quarters", value: String(DEFAULT_ATTRITION_QUARTERS), desc: "Quarters of exits (the current quarter counts as one)." },
    { key: "attrition_rate", value: String(DEFAULT_ATTRITION_RATE), desc: "Yearly attrition as a share of headcount." },
    { key: "attendance_presence_rate", value: String(DEFAULT_PRESENCE_RATE), desc: "Share of working days marked present." },
    { key: "random_seed", value: String(DEFAULT_SEED), desc: "Seed of the deterministic random generator; the same seed gives the same dataset." },
    { key: "company_timezone", value: COMPANY_DEFAULTS.timezone, desc: "Timezone for locations without one." },
  ].map((r) => ({ company, ...r }));
}

/** Role template -> the console (cockpit id) the account opens first. */
const CONSOLE_OF_ROLE: Readonly<Record<string, string>> = {
  owner: "hr-operations-console", "hr-admin": "hr-operations-console", "hr-manager": "hr-operations-console", "payroll-admin": "payroll-control-room", "finance-approver": "payroll-control-room",
  manager: "manager-cockpit", employee: "employee-home", auditor: "nucleus-intelligence", "time-office": "attendance-intelligence", "it-admin": "nucleus-intelligence", "asset-admin": "hr-operations-console",
};
/** Workbook role (44_Demo_Users) -> role template of the application. */
const ROLE_OF_WORKBOOK: Readonly<Record<string, string>> = { "R-PLANT-HR": "hr-admin", "R-PAYROLL": "payroll-admin", "R-MANAGER": "manager", "R-HRHEAD": "hr-manager", "R-FINANCE": "finance-approver", "R-DIRECTOR": "hr-manager", "R-COMPLIANCE": "auditor", "R-EMPLOYEE": "employee" };
const PASSWORD_SOURCE = "N_DEFAULT_PASSWORD (.env.local)";
const EXCLUDED_LOCAL_PARTS = new Set(["superadmin"]);
const titleOf = (code: string) => code.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

type Company = { slug: string; name: string; legalName: string; domain: string; industry: string; demo: boolean; headcount: number; profile: "software" | "bfsi" | "logistics" | "manufacturing"; owner: string; /** Legal entity of the demo workbook this company is loaded from. */ entity: string | null };

/** 160 employees across the four companies: IT 50, manufacturing 40, BFSI 40, logistics 30. */
const MANUFACTURING_HEADCOUNT = 40;
/** Kaveri Logistics: warehouses, fleet depot and head office. */
const LOGISTICS_HEADCOUNT = 30;
const WORKBOOK_COMPANIES: ReadonlyArray<{ slug: string; name: string; entity: string; domain: string }> = [
  { slug: "vindhya-precision", name: "Vindhya Precision Engineering Pvt. Ltd.", entity: "LE-01", domain: COMPANY_LOGIN_DOMAINS["vindhya-precision"]! },
  { slug: "vindhya-components", name: "Kaveri Logistics & Warehousing Pvt. Ltd.", entity: "LE-02", domain: COMPANY_LOGIN_DOMAINS["vindhya-components"]! },
];

/** The final company plan: the platform's own software company, a second software company and the two demo clients of the demo workbook. Nothing else. */
function companies(): Company[] {
  const owner = `${COMPANY_DEFAULTS.ownerLocalPart}@${COMPANY_DEFAULTS.emailDomain}`;
  const workbook = readSourceTab(TABS.find((t) => t.name === "11_employee_archetypes")!, dir);
  return [
    { slug: "nucleus-suite", name: "Nucleus Infotech Solutions Pvt. Ltd.", legalName: "Nucleus Infotech Solutions Pvt. Ltd.", domain: COMPANY_LOGIN_DOMAINS["nucleus-suite"]!, industry: "Software product company", demo: false, headcount: 50, profile: "software", owner, entity: null },
    { slug: "nucleus-hrms", name: "Sahyadri Finserv Pvt. Ltd.", legalName: "Sahyadri Finserv Pvt. Ltd.", domain: COMPANY_LOGIN_DOMAINS["nucleus-hrms"]!, industry: "Banking and financial services (BFSI)", demo: false, headcount: 40, profile: "bfsi", owner, entity: null },
    { slug: "vindhya-components", name: "Kaveri Logistics & Warehousing Pvt. Ltd.", legalName: "Kaveri Logistics & Warehousing Pvt. Ltd.", domain: COMPANY_LOGIN_DOMAINS["vindhya-components"]!, industry: "Logistics and warehousing", demo: true, headcount: LOGISTICS_HEADCOUNT, profile: "logistics", owner, entity: null },
    ...WORKBOOK_COMPANIES.filter((w) => w.slug !== "vindhya-components").map((w): Company => ({ slug: w.slug, name: w.name, legalName: w.name, domain: w.domain, industry: "Manufacturing (precision components)", demo: true, headcount: Math.min(MANUFACTURING_HEADCOUNT, workbook.filter((r) => r.entity === w.entity).length), profile: "manufacturing", owner, entity: w.entity })),
  ];
}

/** Mailbox -> role template, the designation titles the linked employee should hold, and what the account is for. */
const MAILBOXES: ReadonlyArray<{ local: string; role: string; hint: string; purpose: string }> = [
  { local: "hradmin", role: "hr-admin", hint: "HR Executive|HR Coordinator", purpose: "Day-to-day HR operations: employee records, leave and attendance corrections, onboarding." },
  { local: "hrmanager", role: "hr-manager", hint: "HR Manager|HR Business Partner", purpose: "HR approvals, policies, exits and the people dashboards." },
  { local: "payroll", role: "payroll-admin", hint: "Accounts Executive|Accountant", purpose: "Payroll runs: calculate, review variances and submit for approval." },
  { local: "finance", role: "finance-approver", hint: "Senior Accountant|Accountant|Accounts Assistant", purpose: "Finance approval and posting of payroll and the journal." },
  { local: "manager", role: "manager", hint: "Engineering Manager|Manager", purpose: "Own team: approvals, team calendar, manager cockpit (has direct reports)." },
  { local: "lead", role: "manager", hint: "Principal Engineer|Senior Software Engineer|Lead", purpose: "Team lead view of the manager cockpit (has direct reports)." },
  { local: "architect", role: "employee", hint: "Principal Engineer|Architect|Staff", purpose: "Self-service view of a senior individual contributor." },
  { local: "auditor", role: "auditor", hint: "Compliance Officer|Risk Analyst", purpose: "Read-only audit view of records, approvals and statutory evidence." },
  { local: "recruiter", role: "hr-admin", hint: "Talent Acquisition", purpose: "Recruitment screens (no separate recruiter role template exists; granted the HR admin role)." },
  { local: "employee", role: "employee", hint: "Software Engineer", purpose: "Employee self-service: own profile, leave, attendance, payslips." },
  { local: "timeoffice", role: "time-office", hint: "HR Coordinator|Systems Administrator", purpose: "Attendance, shifts, regularisations and the time-office desk." },
  { local: "itadmin", role: "it-admin", hint: "Systems Administrator|DevOps", purpose: "IT administration: access, devices and integrations." },
  { local: "assets", role: "asset-admin", hint: "Systems Administrator|Accounts Assistant", purpose: "Asset catalogue, issue and recovery." },
];

function loginRows(company: Company, archetypes: Row[]): Row[] {
  const rows = new Map<string, Row>();
  const add = (row: Row) => { const local = String(row.email).split("@")[0]!; if (!EXCLUDED_LOCAL_PARTS.has(local)) rows.set(String(row.email), row); };
  const roleName: Record<string, string> = { owner: "Workspace Owner", "hr-admin": "HR Admin", "hr-manager": "HR Manager", "payroll-admin": "Payroll Admin", "finance-approver": "Finance Approver", manager: "Manager", employee: "Employee", auditor: "Auditor", "time-office": "Time Office", "it-admin": "IT Admin", "asset-admin": "Asset Admin" };
  for (const m of [...COMPANY_STANDARD_LOGINS.map((l) => ({ ...l, hint: "" })), ...MAILBOXES]) {
    add({ company: company.slug, email: `${m.local}@${company.domain}`, display_name: `${roleName[m.role] ?? titleOf(m.role)} (${m.local}) - ${company.name}`, role_code: m.role, role_name: roleName[m.role] ?? titleOf(m.role), default_console: CONSOLE_OF_ROLE[m.role] ?? "employee-home",
      what_to_test: m.purpose, password_source: PASSWORD_SOURCE, linked_employee: null, designation_hint: company.profile === "software" && m.hint ? m.hint : null });
  }
  if (company.profile === "manufacturing") {
    for (const r of sheetOf("dataset", "44_Demo_Users").slice(1)) {
      const login = text(r[1]);
      if (!/^[a-z.]+$/.test(login) || !archetypes.some((a) => a.code === text(r[3]))) continue;
      const role = ROLE_OF_WORKBOOK[text(r[4])] ?? "employee";
      add({ company: company.slug, email: `${login}@${company.domain}`, display_name: text(r[2]), role_code: role, role_name: roleName[role] ?? titleOf(role), default_console: CONSOLE_OF_ROLE[role] ?? "employee-home",
        what_to_test: `${text(r[6])}. ${text(r[7])}`.slice(0, 400), password_source: PASSWORD_SOURCE, linked_employee: text(r[3]) || null, designation_hint: null });
    }
  }
  return [...rows.values()];
}

/**
 * Keeps `headcount` employees of a workbook entity: every manager first (so each kept employee's manager is kept), then
 * the others in workbook order. Everything keyed on employees is filtered by the kept set afterwards.
 */
function trimWorkforce(rows: Row[], headcount: number): Row[] {
  if (rows.length <= headcount) return rows;
  const byCode = new Map(rows.map((r) => [String(r.code), r]));
  const keep = new Set<string>();
  const add = (code: string) => {
    // Walk up the reporting line so nobody is kept without their manager.
    for (let c: string | undefined = code; c && !keep.has(c) && byCode.has(c); c = byCode.get(c)?.manager ? String(byCode.get(c)?.manager) : undefined) keep.add(c);
  };
  for (const r of rows) if (rows.some((o) => String(o.manager) === String(r.code))) add(String(r.code));
  for (const r of rows) { if (keep.size >= headcount) break; add(String(r.code)); }
  return rows.filter((r) => keep.has(String(r.code)));
}

/** Rows of the demo workbook that belong to one legal entity (its locations, employees and everything keyed on them); shared masters go in whole. */
function workbookTabs(co: Company): ProfileTabs {
  const entity = co.entity!;
  const all: ProfileTabs = {};
  for (const tab of TABS) if (tab.source) all[tab.name] = readSourceTab(tab, dir);
  const locations = (all["02_locations"] ?? []).filter((r) => r.entity === entity);
  const locs = new Set(locations.map((r) => String(r.code)));
  const archetypes = trimWorkforce((all["11_employee_archetypes"] ?? []).filter((r) => r.entity === entity), co.headcount);
  const emps = new Set(archetypes.map((r) => String(r.code)));
  const loans = (all["21_loans"] ?? []).filter((r) => emps.has(String(r.employee)));
  const loanCodes = new Set(loans.map((r) => String(r.code)));
  const vendors = (all["34_vendors"] ?? []).filter((r) => locs.has(String(r.site)));
  const vendorCodes = new Set(vendors.map((r) => String(r.code)));
  const byEmployee = (tab: string) => (all[tab] ?? []).filter((r) => emps.has(String(r.employee)));
  const out: ProfileTabs = {
    "01_legal_entities": (all["01_legal_entities"] ?? []).filter((r) => r.code === entity),
    "02_locations": locations,
    "03_org_units": (all["03_org_units"] ?? []).map((r) => ({ ...r, primary_location: r.primary_location && locs.has(String(r.primary_location)) ? r.primary_location : null })),
    "04_designations": all["04_designations"] ?? [], "05_worker_classes": all["05_worker_classes"] ?? [], "06_shifts": all["06_shifts"] ?? [], "07_attendance_rules": all["07_attendance_rules"] ?? [],
    "08_holidays": (all["08_holidays"] ?? []).flatMap((r) => { const own = String(r.applicable_locations ?? "").split(",").map((x) => x.trim()).filter((x) => locs.has(x)); return own.length ? [{ ...r, applicable_locations: own.join(",") }] : []; }),
    "09_sanctioned_manpower": (all["09_sanctioned_manpower"] ?? []).filter((r) => locs.has(String(r.location))),
    "10_positions": (all["10_positions"] ?? []).filter((r) => locs.has(String(r.location))),
    "11_employee_archetypes": archetypes,
    "12_salary_structures": (all["12_salary_structures"] ?? []).filter((r) => emps.has(String(r.code))),
    "13_leave_types": all["13_leave_types"] ?? [], "14_leave_policies": all["14_leave_policies"] ?? [],
    "15_loan_products": loanProductRows(co.slug),
    "16_statutory_calendar": (all["16_statutory_calendar"] ?? []).filter((r) => r.entity === entity),
    "17_statutory_forms": (all["17_statutory_forms"] ?? []).filter((r) => r.entity === entity),
    "21_loans": loans,
    "22_loan_guarantors": (all["22_loan_guarantors"] ?? []).filter((r) => loanCodes.has(String(r.loan))),
    "34_vendors": vendors,
    "35_contractor_invoices": (all["35_contractor_invoices"] ?? []).filter((r) => vendorCodes.has(String(r.vendor))),
  };
  for (const tab of ["23_gate_passes", "24_overtime", "25_compoff", "26_leave_requests", "27_exit_clearance", "28_regularisations", "29_punch_events", "30_expected_attendance", "31_leave_ledger", "32_shift_roster", "33_attendance_exceptions"]) out[tab] = byEmployee(tab);
  for (const rows of Object.values(out)) for (const r of rows) r.company = co.slug;
  return out;
}

/** Rows of every tab for one company. */
function companyTabs(co: Company, today: string): ProfileTabs {
  const out: ProfileTabs = {};
  if (co.profile !== "manufacturing") {
    const profile = co.profile === "bfsi" ? BFSI : co.profile === "logistics" ? LOGISTICS : undefined;
    Object.assign(out, expandSoftware(co.slug, co.headcount, today, co.legalName, profile));
    Object.assign(out, expandSoftwareScenarios(co.slug, out, today));
  } else {
    Object.assign(out, workbookTabs(co));
  }
  out["18_scenarios"] = scenarioRows(co.slug);
  out["19_volume_settings"] = settingRows(co.slug, co.headcount);
  out["20_demo_logins"] = loginRows(co, out["11_employee_archetypes"] ?? []);
  return out;
}

function main(): void {
  const book = XLSX.utils.book_new();
  const readme: unknown[][] = [
    ["Nucleus seed master sheet"], [],
    ["Purpose", "Single input of the seed generator. npm run seed:from-sheet validates every tab and loads master data, workforce, scenarios, volume and coverage."],
    ["Layout", "Row 1 = column names (must match), row 2 = column description, data from row 3. A cell may be empty only where the description says optional."],
    ["Keys", "Every tab has a natural-code key; editing a row updates it in place, adding a row inserts it, nothing is deleted."],
    ["Generated", `${new Date().toISOString().slice(0, 10)} by npm run seed:sheet:build from the workbooks in ${dir}.`], [],
    ["Tab", "Key", "Rows", "About"],
  ];
  const today = new Date().toISOString().slice(0, 10);
  const cos = companies();
  const perCompany = cos.map((co) => companyTabs(co, today));
  const tabsOut: Array<[Tab, Row[]]> = TABS.map((t) => [t, t.name === "00_companies"
    ? cos.map((co) => ({ slug: co.slug, name: co.name, domain: co.domain, industry: co.industry, demo: co.demo ? "Y" : "N", country: COMPANY_DEFAULTS.country, currency: COMPANY_DEFAULTS.currency, timezone: COMPANY_DEFAULTS.timezone, headcount: co.headcount, profile: co.profile, owner_email: co.owner, legal_name: co.legalName, entity: co.entity }))
    : perCompany.flatMap((p) => p[t.name] ?? [])]);
  for (const [t, rows] of tabsOut) readme.push([t.name, t.key.join(" + "), rows.length, t.note]);
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(readme), "00_README");
  for (const [t, rows] of tabsOut) {
    const aoa: unknown[][] = [t.cols.map((c) => c.name), t.cols.map((c) => `${c.desc} [${{ t: "text", i: "integer", n: "number", d: "date YYYY-MM-DD", y: "Y/N", h: "time HH:MM" }[c.type]}${c.optional ? ", optional" : ""}]`)];
    for (const r of rows) aoa.push(t.cols.map((c) => r[c.name] ?? null));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = t.cols.map((c) => ({ wch: Math.min(48, Math.max(c.name.length, 14)) }));
    XLSX.utils.book_append_sheet(book, ws, t.name);
  }
  mkdirSync(dirname(out), { recursive: true });
  XLSX.writeFile(book, out);
  for (const [t, rows] of tabsOut) console.info(`${t.name.padEnd(28)} ${String(rows.length).padStart(4)} rows`);
  console.info(`\nWritten ${out}`);
}

main();
