/**
 * Company data profiles. A profile is a compact DEFINITION (locations, departments with weights, designation ladders, shifts, holidays,
 * statutory items); `expandSoftware` turns it into the rows of the master-sheet tabs by code. Nothing here is a record: counts of
 * sanctioned positions, archetypes and salary structures are computed from the weights and the target headcount.
 *
 * software: Shops & Establishment profile (no Factories Act, no gate passes, no shift overtime).
 * The manufacturing profile has no definition here: its rows come from the demo-dataset workbook.
 */
import { addDaysIso, addMonthsIso, lastWeekday } from "./dates";
import type { Row } from "./sheet-schema";

const RANK_PER_BAND = 15;
const FIRST_BAND_RANK = 15;
const MIN_ARCHETYPE_SHARE = 0.4;
const BASIC_PER_RANK = 1250;
const GROSS_OVER_BASIC = 2;
const SENIOR_LEAVE_RANK = 60;
const FILED_STATUS = "Filed";
const DUE_STATUS = "Due";

type Loc = { code: string; name: string; city: string; state: string; stateCode: string; type: string; pin: string; weight: number; ptSet: string; lwfSet: string; payrollGroup: string };
type Desig = { code: string; title: string; rank: number; workerClass?: string };
type Dept = { code: string; name: string; weight: number; ladder: Array<[string, number]>; locations?: string[] };

export const SOFTWARE = {
  entity: { code: "LE-NUCLEUS", name: "Nucleus HRMS Pvt. Ltd.", cin: "U72900KA2019PTC123456", registeredOffice: "Bengaluru, Karnataka", pan: "AABCN1234K", pfCode: "KA/BLR/0098765", gstin: "29AABCN1234K1Z5", financialYear: "Apr-Mar" },
  locations: [
    { code: "LOC-BLR", name: "Bengaluru HQ", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Office", pin: "560103", weight: 52, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "HO" },
    { code: "LOC-PUN", name: "Pune Development Centre", city: "Pune", state: "Maharashtra", stateCode: "MH", type: "Office", pin: "411057", weight: 20, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "PUN" },
    { code: "LOC-HYD", name: "Hyderabad Engineering Centre", city: "Hyderabad", state: "Telangana", stateCode: "TS", type: "Office", pin: "500081", weight: 20, ptSet: "TS-PT-Slab-2026", lwfSet: "TS-LWF", payrollGroup: "HYD" },
    { code: "LOC-REM", name: "Remote (India)", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Remote", pin: "560103", weight: 8, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "HO" },
  ] as Loc[],
  designations: [
    { code: "DES-CEO", title: "Chief Executive Officer", rank: 100 }, { code: "DES-CTO", title: "Chief Technology Officer", rank: 96 },
    { code: "DES-VPE", title: "VP Engineering", rank: 92 }, { code: "DES-DIR", title: "Director", rank: 85 }, { code: "DES-ARC", title: "Architect", rank: 75 },
    { code: "DES-PRN", title: "Principal Engineer", rank: 70 }, { code: "DES-MGR", title: "Manager", rank: 65 }, { code: "DES-STF", title: "Staff Engineer", rank: 60 },
    { code: "DES-SSE", title: "Senior Software Engineer", rank: 50 }, { code: "DES-SE3", title: "Software Engineer III", rank: 42 }, { code: "DES-SE2", title: "Software Engineer II", rank: 32 },
    { code: "DES-SE1", title: "Software Engineer I", rank: 22 }, { code: "DES-INT", title: "Software Engineering Intern", rank: 10, workerClass: "WC-INT" },
    { code: "DES-CSE", title: "Contract Software Engineer", rank: 30, workerClass: "WC-FTC" },
    { code: "DES-PM", title: "Product Manager", rank: 48 }, { code: "DES-APM", title: "Associate Product Manager", rank: 28 }, { code: "DES-SPM", title: "Senior Product Manager", rank: 58 },
    { code: "DES-QA", title: "QA Engineer", rank: 30 }, { code: "DES-SQA", title: "Senior QA Engineer", rank: 45 }, { code: "DES-QAL", title: "QA Lead", rank: 58 },
    { code: "DES-SRE", title: "Site Reliability Engineer", rank: 40 }, { code: "DES-SSR", title: "Senior SRE", rank: 52 }, { code: "DES-DVO", title: "DevOps Engineer", rank: 34 },
    { code: "DES-DSN", title: "Product Designer", rank: 34 }, { code: "DES-SDS", title: "Senior Designer", rank: 48 }, { code: "DES-DAN", title: "Data Analyst", rank: 30 },
    { code: "DES-DSC", title: "Data Scientist", rank: 46 }, { code: "DES-MLE", title: "ML Engineer", rank: 50 }, { code: "DES-CSM", title: "Customer Success Manager", rank: 42 },
    { code: "DES-SUP", title: "Support Engineer", rank: 24 }, { code: "DES-AE", title: "Account Executive", rank: 36 }, { code: "DES-SLM", title: "Sales Manager", rank: 56 },
    { code: "DES-ACC", title: "Accountant", rank: 30 }, { code: "DES-FNM", title: "Finance Manager", rank: 56 }, { code: "DES-HRE", title: "HR Executive", rank: 26 },
    { code: "DES-HRB", title: "HR Business Partner", rank: 46 }, { code: "DES-HRM", title: "HR Manager", rank: 56 }, { code: "DES-CMP", title: "Compliance Officer", rank: 36 },
    { code: "DES-RSK", title: "Risk Analyst", rank: 40 }, { code: "DES-ITA", title: "IT Administrator", rank: 30 }, { code: "DES-ITM", title: "IT Manager", rank: 56 },
  ] as Desig[],
  /** Department weight = share of headcount; ladder entries = [designation code, relative weight within the department]. */
  departments: [
    { code: "OU-110", name: "Engineering", weight: 36, ladder: [["DES-SE1", 20], ["DES-SE2", 24], ["DES-SE3", 17], ["DES-SSE", 15], ["DES-STF", 5], ["DES-PRN", 3], ["DES-ARC", 2], ["DES-MGR", 6], ["DES-DIR", 1], ["DES-INT", 4], ["DES-CSE", 3]] },
    { code: "OU-120", name: "Product Management", weight: 7, ladder: [["DES-APM", 25], ["DES-PM", 40], ["DES-SPM", 25], ["DES-DIR", 10]] },
    { code: "OU-130", name: "Quality Engineering", weight: 10, ladder: [["DES-QA", 50], ["DES-SQA", 30], ["DES-QAL", 12], ["DES-MGR", 8]] },
    { code: "OU-140", name: "Cloud Operations / DevOps", weight: 9, ladder: [["DES-DVO", 35], ["DES-SRE", 35], ["DES-SSR", 20], ["DES-MGR", 10]] },
    { code: "OU-150", name: "Design (UX)", weight: 4, ladder: [["DES-DSN", 55], ["DES-SDS", 35], ["DES-MGR", 10]] },
    { code: "OU-160", name: "Data & AI", weight: 6, ladder: [["DES-DAN", 35], ["DES-DSC", 30], ["DES-MLE", 25], ["DES-MGR", 10]] },
    { code: "OU-170", name: "Customer Success", weight: 8, ladder: [["DES-SUP", 45], ["DES-CSM", 40], ["DES-MGR", 15]] },
    { code: "OU-180", name: "Sales & Marketing", weight: 8, ladder: [["DES-AE", 60], ["DES-SLM", 25], ["DES-DIR", 15]] },
    { code: "OU-190", name: "Finance", weight: 4, ladder: [["DES-ACC", 65], ["DES-FNM", 35]], locations: ["LOC-BLR"] },
    { code: "OU-200", name: "Human Resources", weight: 4, ladder: [["DES-HRE", 40], ["DES-HRB", 40], ["DES-HRM", 20]], locations: ["LOC-BLR", "LOC-PUN"] },
    { code: "OU-210", name: "Risk & Compliance", weight: 2, ladder: [["DES-CMP", 60], ["DES-RSK", 40]], locations: ["LOC-BLR"] },
    { code: "OU-220", name: "IT", weight: 2, ladder: [["DES-ITA", 70], ["DES-ITM", 30]], locations: ["LOC-BLR", "LOC-HYD"] },
  ] as Dept[],
  /** Executive office: one head per designation at headquarters. */
  executives: ["DES-CEO", "DES-CTO", "DES-VPE"],
  shifts: [
    { code: "SH-GEN", name: "General shift 09:30-18:30", group: "GENERAL", start: "09:30", end: "18:30", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-FLX", name: "Flexi shift 10:00-19:00 (core 11:00-16:00)", group: "FLEXI", start: "10:00", end: "19:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-HYB", name: "Hybrid shift 09:00-18:00", group: "HYBRID", start: "09:00", end: "18:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-SUP", name: "Support shift 06:30-15:30", group: "SUPPORT", start: "06:30", end: "15:30", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-LATE", name: "Support late shift 14:00-23:00", group: "SUPPORT", start: "14:00", end: "23:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-NOC", name: "NOC night shift 22:00-07:00", group: "NOC", start: "22:00", end: "07:00", minutes: 540, brk: 60, cross: "Y", half: 450, absent: 270, ot: 0, auto: "N" },
  ],
  /** Department -> shift codes used (first = default). */
  shiftsOf: { "OU-140": ["SH-FLX", "SH-NOC"], "OU-170": ["SH-SUP", "SH-LATE", "SH-GEN"], "OU-110": ["SH-HYB", "SH-FLX"], "OU-130": ["SH-HYB"] } as Record<string, string[]>,
  defaultShift: "SH-GEN",
  /** [month-day, name, applicable location codes or ALL] for the current year. */
  holidays: [
    ["01-26", "Republic Day", "ALL"], ["03-04", "Holi", "ALL"], ["03-19", "Ugadi", "LOC-BLR,LOC-HYD,LOC-REM"], ["04-03", "Good Friday", "ALL"], ["04-14", "Dr. Ambedkar Jayanti", "LOC-PUN,LOC-HYD"],
    ["05-01", "Maharashtra Day / May Day", "ALL"], ["08-15", "Independence Day", "ALL"], ["09-14", "Ganesh Chaturthi", "LOC-BLR,LOC-PUN,LOC-HYD"], ["10-02", "Gandhi Jayanti", "ALL"],
    ["10-20", "Dussehra", "ALL"], ["11-01", "Kannada Rajyotsava", "LOC-BLR,LOC-REM"], ["11-08", "Diwali", "ALL"], ["12-25", "Christmas", "ALL"],
  ] as Array<[string, string, string]>,
  leaveTypes: [
    { code: "EL", name: "Earned Leave", unit: "Day", accrual: "Monthly", carry: "Yes, up to 30 days", yearEnd: "Encash", maxPerMonth: 10, combine: "CL", bands: "STANDARD,SENIOR" },
    { code: "CL", name: "Casual Leave", unit: "Day", accrual: "Annual on 1 Jan, prorated", carry: "No", yearEnd: "Lapse", maxPerMonth: 3, combine: "EL,SL", bands: "STANDARD,SENIOR" },
    { code: "SL", name: "Sick Leave", unit: "Day", accrual: "Annual on 1 Jan, prorated", carry: "No", yearEnd: "Lapse", maxPerMonth: 4, combine: "CL", bands: "STANDARD,SENIOR" },
    { code: "ML", name: "Maternity Leave", unit: "Day", accrual: "On eligibility", carry: "No", yearEnd: "Lapse", maxPerMonth: 31, combine: "", bands: "STANDARD,SENIOR" },
    { code: "PL", name: "Paternity Leave", unit: "Day", accrual: "On eligibility", carry: "No", yearEnd: "Lapse", maxPerMonth: 10, combine: "", bands: "STANDARD,SENIOR" },
    { code: "COFF", name: "Compensatory Off", unit: "Day", accrual: "On approved weekend or holiday work", carry: "No", yearEnd: "Lapse", maxPerMonth: 4, combine: "", bands: "STANDARD,SENIOR" },
  ],
  /** [leave type, standard annual days, senior annual days, frequency] */
  leaveAnnual: [["EL", 18, 24, "Monthly"], ["CL", 8, 8, "Annual"], ["SL", 8, 8, "Annual"], ["ML", 182, 182, "On eligibility"], ["PL", 10, 10, "On eligibility"], ["COFF", 0, 0, "On approval"]] as Array<[string, number, number, string]>,
  loanProducts: [["Salary advance", 1, 6], ["Laptop and device loan", 2, 12], ["Relocation advance", 3, 12], ["Emergency loan", 4, 24]] as Array<[string, number, number]>,
  /** Statutory obligations generated monthly: [code, name, authority, state or Central, due day, applies to location state code or null] */
  monthly: [["PF", "PF ECR and challan", "EPFO", "Central", 15, null], ["ESI", "ESI contribution", "ESIC", "Central", 15, null], ["TDS", "TDS deposit", "Income Tax", "Central", 7, null],
    ["PT-KA", "Professional tax - Karnataka", "Karnataka Commercial Taxes", "KA", 20, "KA"], ["PT-MH", "Professional tax - Maharashtra", "Maharashtra GST Department", "MH", 30, "MH"], ["PT-TS", "Professional tax - Telangana", "Telangana Commercial Taxes", "TS", 10, "TS"]] as Array<[string, string, string, string, number, string | null]>,
  forms: [["SE-REG", "Shops and Establishments registration certificate", "Karnataka Shops and Commercial Establishments Act", "KA", "LOC-BLR"], ["SE-REG", "Shops and Establishments registration certificate", "Maharashtra Shops and Establishments Act", "MH", "LOC-PUN"],
    ["SE-REG", "Shops and Establishments registration certificate", "Telangana Shops and Establishments Act", "TS", "LOC-HYD"], ["PF-REG", "PF establishment code allotment", "EPF Act", "KA", "LOC-BLR"]] as Array<[string, string, string, string, string]>,
};

export const bandOf = (rank: number): string => `L${Math.min(6, Math.max(1, Math.floor((rank - FIRST_BAND_RANK) / RANK_PER_BAND) + 1))}`;
const pad = (n: number, w = 3) => String(n).padStart(w, "0");
const bool = (b: boolean) => (b ? "Y" : "N");

export type ProfileTabs = Record<string, Row[]>;

/**
 * Statutory identity per software company. Each company is its own legal person, so CIN, PAN, PF code and GSTIN never repeat
 * across companies (checked by scripts/admin/company-identifiers.ts); a company without an entry uses the profile's own identity.
 */
const ENTITY_IDENTITY: Readonly<Record<string, Partial<typeof SOFTWARE.entity>>> = {
  "nucleus-hrms": { cin: "U72200MH2021PTC364518", pan: "AAGCN5927R", pfCode: "MH/PUN/0187342", gstin: "27AAGCN5927R1ZM" },
};

/** Rows of every master-sheet tab for a software company. `today` anchors relative dates (statutory periods, scenario dates). */
export function expandSoftware(company: string, headcount: number, today: string, legalName: string, P: typeof SOFTWARE = SOFTWARE): ProfileTabs {
  const c = (r: Row): Row => ({ company, ...r });
  const out: ProfileTabs = {};
  const desig = new Map(P.designations.map((d) => [d.code, d]));
  const id = { ...P.entity, ...ENTITY_IDENTITY[company] };
  out["01_legal_entities"] = [c({ code: id.code, name: legalName, cin: id.cin, registered_office: id.registeredOffice, pan: id.pan, pf_code: id.pfCode, gstin: id.gstin, financial_year: id.financialYear, status: "Active" })];
  out["02_locations"] = P.locations.map((l) => c({ code: l.code, name: l.name, entity: P.entity.code, city: l.city, state: l.state, state_code: l.stateCode, establishment_type: l.type, pin: l.pin, factory_licence: null, pt_slab_set: l.ptSet, lwf_set: l.lwfSet, payroll_group: l.payrollGroup, factory_act: "N", timezone: null }));
  const exec = { code: "OU-100", name: "Executive Office" };
  out["03_org_units"] = [c({ code: exec.code, name: exec.name, parent: null, level: 1, type: "Function", primary_location: "LOC-BLR", cost_centre: "CC-1000" }),
    ...P.departments.map((d, i) => c({ code: d.code, name: d.name, parent: exec.code, level: 2, type: "Function", primary_location: d.locations?.[0] ?? "LOC-BLR", cost_centre: `CC-${2000 + i * 100}` }))];
  const used = new Set<string>([...P.executives, ...P.departments.flatMap((d) => d.ladder.map(([k]) => k))]);
  out["04_designations"] = P.designations.filter((d) => used.has(d.code)).map((d) => c({ code: d.code, title: d.title, band: bandOf(d.rank), exempt_grace: bool(d.rank >= SENIOR_LEAVE_RANK), leave_band: d.rank >= SENIOR_LEAVE_RANK ? "SENIOR" : "STANDARD", overtime_default: "None",
    notice_days: d.rank >= 80 ? 90 : d.rank >= SENIOR_LEAVE_RANK ? 60 : 30, grade_rank: d.rank, default_leave_scheme: d.rank >= SENIOR_LEAVE_RANK ? "LS-SNR" : "LS-STD" }));
  out["05_worker_classes"] = [["WC-PERM", "Permanent", "Monthly", "All"], ["WC-FTC", "Fixed Term Contract", "Monthly", "None"], ["WC-INT", "Intern", "Stipend", "None"]].map(([code, label, wage]) =>
    c({ code, label, has_rest_days: "Y", rest_day_pattern: "Saturday and Sunday", wage_type: wage, overtime_eligibility: "None", leave_eligible: code === "WC-INT" ? "N" : "Y", statutory_set: code === "WC-INT" ? "None" : "PF+ESI+PT+Gratuity", obligation: "Direct" }));
  out["06_shifts"] = P.shifts.map((s) => c({ code: s.code, name: s.name, group: s.group, start: s.start, end: s.end, duration_min: s.minutes, break_paid_min: s.brk, break_deducted_min: 0, crosses_midnight: s.cross, half_day_below_min: s.half, absent_below_min: s.absent, ot_after_min: null, auto_detect: s.auto }));
  out["07_attendance_rules"] = [c({ shift_hours: 9, half_day_below_min: 450, absent_below_min: 270, grace_in_min: 15, grace_out_min: 15, late_allowed_per_month: 3, long_night_after: "03:00", next_day_relief_until: "11:00" })];
  const year = today.slice(0, 4);
  out["08_holidays"] = P.holidays.map(([md, name, locs]) => c({ date: `${year}-${md}`, name, applicable_locations: locs === "ALL" ? P.locations.map((l) => l.code).join(",") : locs, type: "Festival" }));

  // Sanctioned strength and archetypes from the weights (computed, not listed).
  const locWeight = (d: Dept) => { const ls = P.locations.filter((l) => !d.locations || d.locations.includes(l.code)); const sum = ls.reduce((n, l) => n + l.weight, 0); return ls.map((l) => ({ l, w: l.weight / sum })); };
  const lines: Array<{ dept: Dept | null; des: string; loc: string; n: number }> = [];
  for (const des of P.executives) lines.push({ dept: null, des, loc: "LOC-BLR", n: 1 });
  const total = P.departments.reduce((n, d) => n + d.weight, 0);
  for (const d of P.departments) {
    const ladderSum = d.ladder.reduce((n, [, w]) => n + w, 0);
    for (const [des, w] of d.ladder) for (const { l, w: lw } of locWeight(d)) {
      const raw = headcount * (d.weight / total) * (w / ladderSum) * lw;
      if (raw >= MIN_ARCHETYPE_SHARE) lines.push({ dept: d, des, loc: l.code, n: Math.max(1, Math.round(raw)) });
    }
  }
  const unitOf = (d: Dept | null) => d?.code ?? exec.code;
  out["09_sanctioned_manpower"] = lines.map((ln, i) => c({ code: `SM-${pad(i + 1)}`, org_unit: unitOf(ln.dept), designation: ln.des, location: ln.loc, sanctioned: ln.n + (ln.n > 2 ? 1 : 0), filled: ln.n, open_requisitions: ln.n > 2 ? 1 : 0, effective_from: `${year}-04-01` }));
  out["11_employee_archetypes"] = lines.map((ln) => {
    const d = desig.get(ln.des)!;
    const shifts = (ln.dept && P.shiftsOf[ln.dept.code]) || [P.defaultShift];
    return c({ code: `ARC-${ln.dept?.code ?? exec.code}-${ln.des.replace("DES-", "")}-${ln.loc.replace("LOC-", "")}`, name: `${d.title} (${ln.dept?.name ?? exec.name}, ${ln.loc})`, entity: P.entity.code, location: ln.loc, org_unit: unitOf(ln.dept), designation: ln.des,
      worker_class: d.workerClass ?? "WC-PERM", default_shift: ln.loc === "LOC-REM" ? "SH-FLX" : shifts[0]!, manager: null, status: "Active", rest_day_applicable: "Y", ot_eligible: "N", leave_scheme: d.rank >= SENIOR_LEAVE_RANK ? "LS-SNR" : "LS-STD", trainee_type: d.workerClass === "WC-INT" ? "Intern" : null, grade_rank: d.rank });
  });
  out["12_salary_structures"] = (out["11_employee_archetypes"] as Row[]).map((a) => {
    const basic = Number(a.grade_rank) * BASIC_PER_RANK;
    return c({ code: a.code, wage_type: "Monthly", basic, da: 0, hra: Math.round(basic * 0.5), conveyance: 0, special: Math.round(basic * (GROSS_OVER_BASIC - 1.5)), monthly_gross: basic * GROSS_OVER_BASIC });
  });
  // Positions: filled ones are the employees' own; vacant ones are open requisitions on the largest lines.
  out["10_positions"] = lines.filter((ln) => ln.n > 2).slice(0, 4).map((ln, i) => c({ code: `POS-${3000 + i + 1}`, title: `${desig.get(ln.des)!.title} - ${ln.dept?.name ?? exec.name}`, org_unit: unitOf(ln.dept), location: ln.loc, grade: bandOf(desig.get(ln.des)!.rank), cost_centre: null, status: "Vacant", incumbent: null, last_incumbent: null, vacated_on: addMonthsIso(today, -1) }));

  out["13_leave_types"] = P.leaveTypes.map((l) => c({ code: l.code, name: l.name, unit: l.unit, accrual: l.accrual, carry_forward: l.carry, year_end_action: l.yearEnd, max_per_month: l.maxPerMonth, cannot_combine_with: l.combine || null, expiry_rule: null, applies_to_bands: l.bands }));
  out["14_leave_policies"] = P.leaveAnnual.flatMap(([type, std, snr, freq]) => (["STANDARD", "SENIOR"] as const).map((band) => {
    const days = band === "STANDARD" ? std : snr;
    return c({ code: `LP-${band === "STANDARD" ? "ST" : "SN"}-${type}`, leave_band: band, leave_type: type, annual_days: days, frequency: freq, days_per_period: freq === "Monthly" ? days / 12 : days, wait_months: 0, credit_date: freq === "Annual" ? "1 January" : null, leave_scheme: band === "STANDARD" ? "LS-STD" : "LS-SNR", monthly_cap: null });
  }));
  out["15_loan_products"] = P.loanProducts.map(([name, multiple, tenure]) => c({ code: `LNP-${name.toUpperCase().replace(/[^A-Z0-9]+/g, "-")}`, name, ceiling_multiple: multiple, max_tenure_months: tenure }));
  const rows16: Row[] = [];
  for (let m = -1; m <= 2; m += 1) {
    const due = addMonthsIso(`${today.slice(0, 7)}-01`, m);
    const period = addMonthsIso(due, -1).slice(0, 7);
    for (const [code, name, authority, state, day, ptState] of P.monthly) {
      if (code === "ESI") continue;
      const dueDate = `${due.slice(0, 7)}-${pad(Math.min(day, 28), 2)}`;
      rows16.push(c({ code: `OB-${period.replace("-", "")}-${code}`, name, authority, entity: P.entity.code, state: ptState ?? state, period, due_date: dueDate, owner: null, status: dueDate < today ? FILED_STATUS : DUE_STATUS, evidence: dueDate < today ? "Acknowledgement on file" : null }));
    }
  }
  out["16_statutory_calendar"] = rows16;
  out["17_statutory_forms"] = P.forms.map(([code, form, act, state, loc]) => c({ code: `FRM-${code}-${state}-${year}`, form, act, state, entity: P.entity.code, location: loc, period: year, generated_on: `${year}-04-01`, filed_on: `${year}-04-15`, status: "Registered" }));
  return out;
}

/** Scenario registers for a software company: loans with guarantors, comp-off for weekend support, sandwich and negative-balance leave, regularisations. No gate passes, no shift overtime. */
export function expandSoftwareScenarios(company: string, tabs: ProfileTabs, today: string): ProfileTabs {
  const c = (r: Row): Row => ({ company, ...r });
  const arch = (tabs["11_employee_archetypes"] ?? []).slice().sort((a, b) => Number(b.grade_rank) - Number(a.grade_rank));
  const basic = new Map((tabs["12_salary_structures"] ?? []).map((r) => [String(r.code), Number(r.basic)]));
  const staff = arch.filter((a) => Number(a.grade_rank) < SENIOR_LEAVE_RANK && a.worker_class === "WC-PERM");
  const senior = arch.filter((a) => Number(a.grade_rank) >= SENIOR_LEAVE_RANK);
  const pick = (list: Row[], i: number): string => String(list[i % Math.max(1, list.length)]?.code ?? "");
  const year = today.slice(0, 4);
  const products = new Map((tabs["15_loan_products"] ?? []).map((p) => [String(p.name), p]));
  const loans: Row[] = []; const guarantors: Row[] = [];
  // The company's own first three loan products: two running, one applied for.
  const LOAN_STATUSES = ["Active", "Active", "Applied"];
  const loanPlan = [...products.keys()].slice(0, LOAN_STATUSES.length).map((product, i): [string, string] => [product, LOAN_STATUSES[i] ?? "Applied"]);
  loanPlan.forEach(([product, status], i) => {
    const p = products.get(product);
    if (!p) return;
    const emp = pick(staff, i * 7 + 3);
    const principal = Math.round(Number(p.ceiling_multiple) * (basic.get(emp) ?? 0) * (product === "Salary advance" ? 1 : 1));
    const tenure = Math.min(Number(p.max_tenure_months), 12);
    const code = `LN-${year}-${pad(41 + i, 4)}`;
    loans.push(c({ code, employee: emp, purpose: product, principal, sanctioned_on: addMonthsIso(today, -(3 - i)), tenure_months: tenure, instalment: Math.ceil(principal / tenure), outstanding: status === "Applied" ? principal : Math.round(principal * (1 - (3 - i) / tenure)), status, ceiling_multiple: p.ceiling_multiple }));
    if (i < 2) for (const g of [1, 2]) guarantors.push(c({ loan: code, guarantor: pick(senior, i + g), mandatory: "Y", accepted_on: addMonthsIso(today, -(3 - i)), released_on: null }));
  });
  const friday = lastWeekday(addDaysIso(today, -10), 5);
  const leave: Row[] = [
    c({ code: `LV-${year}-0801`, employee: pick(staff, 1), leave_type: "CL", from: friday, to: addDaysIso(friday, 3), days_applied: 4, days_availed: 4, status: "Approved (weekend sandwiched: 4 days counted)" }),
    c({ code: `LV-${year}-0802`, employee: pick(staff, 2), leave_type: "EL", from: addDaysIso(today, 5), to: addDaysIso(today, 25), days_applied: 15, days_availed: null, status: "Rejected: insufficient balance" }),
    c({ code: `LV-${year}-0803`, employee: pick(staff, 4), leave_type: "EL", from: addDaysIso(today, -30), to: addDaysIso(today, -21), days_applied: 8, days_availed: 6, status: "Availed, early return" }),
    c({ code: `LV-${year}-0804`, employee: pick(staff, 6), leave_type: "SL", from: addDaysIso(today, -3), to: addDaysIso(today, -2), days_applied: 2, days_availed: 2, status: "Approved" }),
    c({ code: `LV-${year}-0805`, employee: pick(staff, 8), leave_type: "COFF", from: addDaysIso(today, 3), to: addDaysIso(today, 3), days_applied: 1, days_availed: null, status: "Pending" }),
  ];
  const sat = lastWeekday(today, 6);
  const ops = arch.filter((a) => a.org_unit === "OU-140");
  const compoff: Row[] = [[addDaysIso(sat, -7), "Consumed"], [addDaysIso(sat, -70), "Lapsed"], [sat, "Open"]].map(([earned, status], i) => c({ code: `CO-${year}-${pad(231 + i, 4)}`, employee: pick(ops.length ? ops : staff, i), earned_on: earned, reason: "Weekend production support (on-call)", days: 1, expires_on: addDaysIso(earned!, 60), status, consumed_on: status === "Consumed" ? addDaysIso(earned!, 20) : null }));
  const regs: Row[] = [c({ code: `RG-${year}-0211`, employee: pick(staff, 10), date: addDaysIso(today, -4), original: "Absent", requested: "Present", reason: "Forgot to punch; worked from home", status: "Pending - supervisor" }),
    c({ code: `RG-${year}-0212`, employee: pick(staff, 11), date: addDaysIso(today, -6), original: "Half day", requested: "Present", reason: "Biometric device offline", status: "Approved" })];
  return { "21_loans": loans, "22_loan_guarantors": guarantors, "23_gate_passes": [], "24_overtime": [], "25_compoff": compoff, "26_leave_requests": leave, "27_exit_clearance": [], "28_regularisations": regs };
}
