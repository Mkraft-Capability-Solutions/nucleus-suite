/**
 * Multi-industry demo data: one company per industry (IT/SaaS, Manufacturing, Healthcare, Retail, BFSI, Consulting), each with
 * industry-appropriate org units, designations, locations, shifts, leave policies, salary structures, a generated workforce and
 * twelve months of operating history.
 *
 *   npx tsx --conditions=react-server scripts/demo/seed-industries.ts [--dry-run] [--industry <it|manufacturing|healthcare|retail|bfsi|consulting>] [--i-know]
 *
 * Nothing is re-implemented here; this script only decides which existing pipeline runs for which company:
 *  - Companies that already fit an industry are mapped, not recreated (IT/SaaS = nucleus-suite, BFSI = nucleus-hrms,
 *    Manufacturing = vindhya-precision). Their profiles were loaded by `seed:from-sheet`. A mapped company that has no operating
 *    history yet (the manufacturing workbook company) gets the volume phase (scripts/demo/seed-volume.ts).
 *  - Missing industries get a sector profile (defined below, same shape as scripts/seed/profiles-sectors.ts). The profile is expanded
 *    by `expandSoftware` / `expandSoftwareScenarios` into the master-sheet tabs, written to a temporary sheet, and loaded by
 *    scripts/seed/from-sheet.ts, which creates the company through seed:company (createPlatformTenant), loads master data,
 *    workforce, scenario registers and demo logins, then runs the 12-month volume phase (attendance, leave, payroll, hiring,
 *    performance, internal jobs, statutory dues, registers).
 *  - Fan-out for every company afterwards: scripts/demo/seed-operational-records.ts (helpdesk, timesheets, field visits, …) and
 *    scripts/demo/seed-travel-expense.ts (travel and expense desk).
 *
 * Idempotent: every step keys rows on natural codes (`on conflict` / `where not exists`), so a re-run writes nothing new.
 * Demo login passwords come only from the environment variable N_DEFAULT_PASSWORD (read by scripts/seed/load-logins.ts); no
 * password is stored anywhere. Database URLs come from MIGRATION_DATABASE_URL via dotenv and are never printed.
 * --dry-run: the sheet is validated, the loader runs in its own dry-run mode (rolled back), nothing else is written.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as XLSX from "xlsx";
import { COMPANY_DEFAULTS, targetProblem } from "../../src/server/setup/seed-company";
import { describeFresh } from "../../src/server/setup/fresh-database";
import { has, flag, migrationUrl, noise, openPool, printTable, tenantTx } from "../setup/shared";
import { expandSoftware, expandSoftwareScenarios, SOFTWARE, type ProfileTabs } from "../seed/profiles";
import { normaliseCell } from "../seed/sheet-reader";
import { rowSchema, TABS, type Row } from "../seed/sheet-schema";
import { COMPANY_LOGIN_DOMAINS } from "../seed/company-domains";
import { DEFAULT_SEED } from "./volume/core";
import { DEFAULT_PRESENCE_RATE } from "./volume/attendance";
import { DEFAULT_ATTRITION_RATE } from "./volume/people";
import { DEFAULT_ATTRITION_QUARTERS, DEFAULT_HISTORY_MONTHS } from "./seed-volume";

type Profile = typeof SOFTWARE;
export const INDUSTRIES = ["it", "manufacturing", "healthcare", "retail", "bfsi", "consulting"] as const;
export type Industry = (typeof INDUSTRIES)[number];

/** Employees generated for a new industry company (same order of size as the mapped companies: 30–50). */
const NEW_COMPANY_HEADCOUNT = 40;
/** Months of finalised payroll the volume phase produces; a mapped company below this has no operating history yet. */
const HISTORY_PAYROLL_RUNS = 12;
const CHILD_TIMEOUT_MS = 120 * 60_000;
const PASSWORD_ENV = "N_DEFAULT_PASSWORD";
const PASSWORD_MIN_LENGTH = 12;
const DEMO_PASSWORD_SOURCE = `${PASSWORD_ENV} (.env.local)`;
const OWNER_EMAIL = `${COMPANY_DEFAULTS.ownerLocalPart}@${COMPANY_DEFAULTS.emailDomain}`;

const COMMON_LEAVE = SOFTWARE.leaveTypes;
const COMMON_MONTHLY = SOFTWARE.monthly;
const PF_REG = (state: string, loc: string): [string, string, string, string, string] => ["PF-REG", "PF establishment code allotment", "EPF Act", state, loc];

/** Hospital group: 24x7 nursing rosters, OPD shifts, clinical establishment / bio-medical waste / AERB / drug licences. */
const HEALTHCARE: Profile = {
  entity: { code: "LE-SUSHRUT", name: "Sushrut Multispeciality Hospitals Pvt. Ltd.", cin: "U86100KA2015PTC081234", registeredOffice: "Bengaluru, Karnataka", pan: "AAHCS5521M", pfCode: "KA/BNG/0156782", gstin: "29AAHCS5521M1ZR", financialYear: "Apr-Mar" },
  locations: [
    { code: "LOC-BLR", name: "Whitefield Hospital, Bengaluru", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Hospital", pin: "560066", weight: 42, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "HO" },
    { code: "LOC-MYS", name: "Mysuru Hospital", city: "Mysuru", state: "Karnataka", stateCode: "KA", type: "Hospital", pin: "570017", weight: 24, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "MYS" },
    { code: "LOC-HYD", name: "Hyderabad Diagnostics Centre", city: "Hyderabad", state: "Telangana", stateCode: "TS", type: "Diagnostic centre", pin: "500034", weight: 18, ptSet: "TS-PT-Slab-2026", lwfSet: "TS-LWF", payrollGroup: "HYD" },
    { code: "LOC-PUN", name: "Pune Day-care Clinic", city: "Pune", state: "Maharashtra", stateCode: "MH", type: "Clinic", pin: "411004", weight: 16, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "PUN" },
  ],
  designations: [
    { code: "DES-CEO", title: "Chief Executive Officer", rank: 100 }, { code: "DES-MDR", title: "Medical Director", rank: 96 }, { code: "DES-CNO", title: "Chief Nursing Officer", rank: 92 },
    { code: "DES-SUR", title: "Consultant Surgeon", rank: 76 }, { code: "DES-CON", title: "Consultant Physician", rank: 75 }, { code: "DES-RAD", title: "Consultant Radiologist", rank: 72 },
    { code: "DES-NSP", title: "Nursing Superintendent", rank: 70 }, { code: "DES-RMO", title: "Resident Medical Officer", rank: 45 }, { code: "DES-JRD", title: "Junior Resident Doctor", rank: 35 },
    { code: "DES-CHN", title: "Charge Nurse", rank: 46 }, { code: "DES-SNR", title: "Staff Nurse", rank: 30 }, { code: "DES-NAS", title: "Nursing Assistant", rank: 16 },
    { code: "DES-RDT", title: "Radiographer", rank: 30 }, { code: "DES-LBT", title: "Lab Technologist", rank: 32 }, { code: "DES-LTC", title: "Lab Technician", rank: 22 },
    { code: "DES-PHB", title: "Phlebotomist", rank: 14 }, { code: "DES-CPH", title: "Chief Pharmacist", rank: 52 }, { code: "DES-PHM", title: "Pharmacist", rank: 30 },
    { code: "DES-PSM", title: "Patient Services Manager", rank: 55 }, { code: "DES-PCO", title: "Patient Coordinator", rank: 24 }, { code: "DES-FDE", title: "Front Desk Executive", rank: 18 },
    { code: "DES-BIL", title: "Billing Executive", rank: 22 }, { code: "DES-ATT", title: "Patient Care Attendant", rank: 10, workerClass: "WC-FTC" }, { code: "DES-HKS", title: "Housekeeping Supervisor", rank: 28 },
    { code: "DES-BME", title: "Biomedical Engineer", rank: 38 }, { code: "DES-QIM", title: "Quality & Infection Control Manager", rank: 58 }, { code: "DES-ACC", title: "Accountant", rank: 30 },
    { code: "DES-FNM", title: "Finance Manager", rank: 56 }, { code: "DES-HRE", title: "HR Executive", rank: 26 }, { code: "DES-HRM", title: "HR Manager", rank: 56 },
    { code: "DES-ITA", title: "IT Administrator", rank: 30 }, { code: "DES-INT", title: "Nursing Intern", rank: 10, workerClass: "WC-INT" },
  ],
  departments: [
    { code: "OU-610", name: "Nursing", weight: 30, ladder: [["DES-SNR", 50], ["DES-NAS", 25], ["DES-CHN", 15], ["DES-NSP", 5], ["DES-INT", 5]] },
    { code: "OU-620", name: "Clinical Services", weight: 18, ladder: [["DES-JRD", 30], ["DES-RMO", 30], ["DES-CON", 25], ["DES-SUR", 15]], locations: ["LOC-BLR", "LOC-MYS", "LOC-PUN"] },
    { code: "OU-630", name: "Diagnostics & Imaging", weight: 10, ladder: [["DES-LTC", 30], ["DES-LBT", 25], ["DES-PHB", 20], ["DES-RDT", 15], ["DES-RAD", 10]] },
    { code: "OU-640", name: "Pharmacy", weight: 6, ladder: [["DES-PHM", 80], ["DES-CPH", 20]], locations: ["LOC-BLR", "LOC-MYS"] },
    { code: "OU-650", name: "Patient Services & Billing", weight: 12, ladder: [["DES-FDE", 30], ["DES-PCO", 30], ["DES-BIL", 30], ["DES-PSM", 10]] },
    { code: "OU-660", name: "Support Services", weight: 10, ladder: [["DES-ATT", 60], ["DES-HKS", 25], ["DES-BME", 15]], locations: ["LOC-BLR", "LOC-MYS"] },
    { code: "OU-670", name: "Quality & Infection Control", weight: 2, ladder: [["DES-QIM", 100]], locations: ["LOC-BLR"] },
    { code: "OU-680", name: "Finance & Accounts", weight: 4, ladder: [["DES-ACC", 70], ["DES-FNM", 30]], locations: ["LOC-BLR"] },
    { code: "OU-690", name: "Human Resources", weight: 4, ladder: [["DES-HRE", 65], ["DES-HRM", 35]], locations: ["LOC-BLR", "LOC-MYS"] },
    { code: "OU-700", name: "Information Technology", weight: 2, ladder: [["DES-ITA", 100]], locations: ["LOC-BLR"] },
  ],
  executives: ["DES-CEO", "DES-MDR", "DES-CNO"],
  shifts: [
    { code: "SH-M", name: "Morning shift 07:00-15:00", group: "ROTATING", start: "07:00", end: "15:00", minutes: 480, brk: 30, cross: "N", half: 420, absent: 240, ot: 1, auto: "Y" },
    { code: "SH-E", name: "Evening shift 15:00-23:00", group: "ROTATING", start: "15:00", end: "23:00", minutes: 480, brk: 30, cross: "N", half: 420, absent: 240, ot: 1, auto: "Y" },
    { code: "SH-N", name: "Night shift 23:00-07:00", group: "ROTATING", start: "23:00", end: "07:00", minutes: 480, brk: 30, cross: "Y", half: 420, absent: 240, ot: 1, auto: "N" },
    { code: "SH-OPD", name: "OPD shift 09:00-17:00", group: "OPD", start: "09:00", end: "17:00", minutes: 480, brk: 45, cross: "N", half: 420, absent: 240, ot: 0, auto: "Y" },
    { code: "SH-GEN", name: "General shift 09:30-18:30", group: "GENERAL", start: "09:30", end: "18:30", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
  ],
  shiftsOf: { "OU-610": ["SH-M", "SH-E", "SH-N"], "OU-620": ["SH-OPD", "SH-N"], "OU-630": ["SH-M", "SH-E"], "OU-650": ["SH-OPD", "SH-E"], "OU-660": ["SH-M", "SH-E", "SH-N"] },
  defaultShift: "SH-GEN",
  holidays: [
    ["01-26", "Republic Day", "ALL"], ["03-19", "Ugadi", "LOC-BLR,LOC-MYS,LOC-HYD"], ["03-19", "Gudi Padwa", "LOC-PUN"], ["05-01", "May Day", "ALL"], ["08-15", "Independence Day", "ALL"],
    ["09-14", "Ganesh Chaturthi", "ALL"], ["10-02", "Gandhi Jayanti", "ALL"], ["10-20", "Dussehra", "ALL"], ["11-01", "Kannada Rajyotsava", "LOC-BLR,LOC-MYS"], ["11-08", "Diwali", "ALL"], ["12-25", "Christmas", "ALL"],
  ],
  leaveTypes: COMMON_LEAVE,
  leaveAnnual: [["EL", 18, 24, "Monthly"], ["CL", 8, 8, "Annual"], ["SL", 12, 12, "Annual"], ["ML", 182, 182, "On eligibility"], ["PL", 10, 10, "On eligibility"], ["COFF", 0, 0, "On approval"]],
  loanProducts: [["Salary advance", 1, 6], ["Festival advance", 2, 10], ["Education loan", 3, 24], ["Emergency medical loan", 4, 24]],
  monthly: COMMON_MONTHLY,
  forms: [["KPME-REG", "Private medical establishment registration", "Karnataka Private Medical Establishments Act 2007", "KA", "LOC-BLR"],
    ["KPME-MYS", "Private medical establishment registration (Mysuru)", "Karnataka Private Medical Establishments Act 2007", "KA", "LOC-MYS"],
    ["BMW-AUTH", "Bio-medical waste authorisation", "Bio-Medical Waste Management Rules 2016", "KA", "LOC-BLR"],
    ["AERB-LIC", "Diagnostic X-ray equipment licence", "Atomic Energy (Radiation Protection) Rules 2004", "TS", "LOC-HYD"],
    ["DL-PHARM", "Retail drug licence (hospital pharmacy)", "Drugs and Cosmetics Act 1940", "KA", "LOC-BLR"], PF_REG("KA", "LOC-BLR")],
};

/** Omnichannel retailer: stores on opening / closing / weekend-peak shifts, a distribution centre on two shifts, seasonal staff. */
const RETAIL: Profile = {
  entity: { code: "LE-KANCHAN", name: "Kanchan Retail Ventures Pvt. Ltd.", cin: "U47190KA2014PTC097531", registeredOffice: "Bengaluru, Karnataka", pan: "AAKCK7342P", pfCode: "KA/BNG/0167321", gstin: "29AAKCK7342P1Z2", financialYear: "Apr-Mar" },
  locations: [
    { code: "LOC-BLR", name: "Bengaluru Head Office & Flagship Store", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Office", pin: "560001", weight: 18, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "HO" },
    { code: "LOC-KRM", name: "Koramangala Store", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Store", pin: "560034", weight: 20, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "STORES" },
    { code: "LOC-PUN", name: "Pune Viman Nagar Store", city: "Pune", state: "Maharashtra", stateCode: "MH", type: "Store", pin: "411014", weight: 20, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "STORES" },
    { code: "LOC-HYD", name: "Hyderabad Banjara Hills Store", city: "Hyderabad", state: "Telangana", stateCode: "TS", type: "Store", pin: "500034", weight: 18, ptSet: "TS-PT-Slab-2026", lwfSet: "TS-LWF", payrollGroup: "STORES" },
    { code: "LOC-HSK", name: "Hoskote Distribution Centre", city: "Hoskote", state: "Karnataka", stateCode: "KA", type: "Warehouse", pin: "562114", weight: 24, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "DC" },
  ],
  designations: [
    { code: "DES-CEO", title: "Chief Executive Officer", rank: 100 }, { code: "DES-COO", title: "Chief Operating Officer", rank: 96 }, { code: "DES-CMO", title: "Chief Merchandising Officer", rank: 92 },
    { code: "DES-ARM", title: "Area Manager", rank: 70 }, { code: "DES-STM", title: "Store Manager", rank: 58 }, { code: "DES-ASM", title: "Assistant Store Manager", rank: 42 },
    { code: "DES-DPM", title: "Department Manager", rank: 34 }, { code: "DES-SAS", title: "Sales Associate", rank: 14 }, { code: "DES-CSH", title: "Cashier", rank: 14 },
    { code: "DES-CSR", title: "Customer Service Representative", rank: 16 }, { code: "DES-SEA", title: "Seasonal Sales Associate", rank: 12, workerClass: "WC-FTC" },
    { code: "DES-VMR", title: "Visual Merchandiser", rank: 26 }, { code: "DES-MCH", title: "Merchandiser", rank: 34 }, { code: "DES-SMC", title: "Senior Merchandiser", rank: 46 },
    { code: "DES-BYR", title: "Category Buyer", rank: 50 }, { code: "DES-DCM", title: "Distribution Centre Manager", rank: 60 }, { code: "DES-WHS", title: "Warehouse Supervisor", rank: 32 },
    { code: "DES-INV", title: "Inventory Controller", rank: 30 }, { code: "DES-PKR", title: "Picker / Packer", rank: 10, workerClass: "WC-FTC" }, { code: "DES-LPO", title: "Loss Prevention Officer", rank: 22 },
    { code: "DES-ECM", title: "E-commerce Executive", rank: 30 }, { code: "DES-DMK", title: "Digital Marketing Manager", rank: 52 }, { code: "DES-ACC", title: "Accountant", rank: 30 },
    { code: "DES-FNM", title: "Finance Manager", rank: 56 }, { code: "DES-HRE", title: "HR Executive", rank: 26 }, { code: "DES-HRM", title: "HR Manager", rank: 56 },
    { code: "DES-ITA", title: "IT Administrator", rank: 30 }, { code: "DES-TRN", title: "Retail Management Trainee", rank: 12, workerClass: "WC-INT" },
  ],
  departments: [
    { code: "OU-710", name: "Store Operations", weight: 44, ladder: [["DES-SAS", 40], ["DES-CSH", 18], ["DES-CSR", 10], ["DES-DPM", 12], ["DES-ASM", 8], ["DES-STM", 6], ["DES-SEA", 6]], locations: ["LOC-BLR", "LOC-KRM", "LOC-PUN", "LOC-HYD"] },
    { code: "OU-720", name: "Merchandising & Buying", weight: 8, ladder: [["DES-MCH", 40], ["DES-SMC", 25], ["DES-BYR", 20], ["DES-VMR", 15]], locations: ["LOC-BLR"] },
    { code: "OU-730", name: "Supply Chain & Distribution", weight: 20, ladder: [["DES-PKR", 55], ["DES-WHS", 20], ["DES-INV", 15], ["DES-DCM", 10]], locations: ["LOC-HSK"] },
    { code: "OU-740", name: "Loss Prevention", weight: 5, ladder: [["DES-LPO", 100]], locations: ["LOC-KRM", "LOC-PUN", "LOC-HYD"] },
    { code: "OU-750", name: "E-commerce & Marketing", weight: 6, ladder: [["DES-ECM", 70], ["DES-DMK", 30]], locations: ["LOC-BLR"] },
    { code: "OU-760", name: "Regional Operations", weight: 3, ladder: [["DES-ARM", 70], ["DES-TRN", 30]], locations: ["LOC-BLR", "LOC-PUN"] },
    { code: "OU-770", name: "Finance & Accounts", weight: 5, ladder: [["DES-ACC", 70], ["DES-FNM", 30]], locations: ["LOC-BLR"] },
    { code: "OU-780", name: "Human Resources", weight: 5, ladder: [["DES-HRE", 65], ["DES-HRM", 35]], locations: ["LOC-BLR"] },
    { code: "OU-790", name: "Information Technology", weight: 4, ladder: [["DES-ITA", 100]], locations: ["LOC-BLR"] },
  ],
  executives: ["DES-CEO", "DES-COO", "DES-CMO"],
  shifts: [
    { code: "SH-OPN", name: "Store opening 09:30-18:30", group: "STORE", start: "09:30", end: "18:30", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-CLS", name: "Store closing 13:00-22:00", group: "STORE", start: "13:00", end: "22:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-WKD", name: "Weekend peak 11:00-21:00", group: "STORE", start: "11:00", end: "21:00", minutes: 600, brk: 60, cross: "N", half: 480, absent: 300, ot: 1, auto: "N" },
    { code: "SH-DCA", name: "DC shift A 06:00-14:00", group: "ROTATING", start: "06:00", end: "14:00", minutes: 480, brk: 30, cross: "N", half: 420, absent: 240, ot: 1, auto: "Y" },
    { code: "SH-DCB", name: "DC shift B 14:00-22:00", group: "ROTATING", start: "14:00", end: "22:00", minutes: 480, brk: 30, cross: "N", half: 420, absent: 240, ot: 1, auto: "Y" },
    { code: "SH-GEN", name: "General shift 09:30-18:30", group: "GENERAL", start: "09:30", end: "18:30", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
  ],
  shiftsOf: { "OU-710": ["SH-OPN", "SH-CLS", "SH-WKD"], "OU-740": ["SH-OPN", "SH-CLS"], "OU-730": ["SH-DCA", "SH-DCB"] },
  defaultShift: "SH-GEN",
  holidays: [
    ["01-26", "Republic Day", "ALL"], ["03-19", "Ugadi", "LOC-BLR,LOC-KRM,LOC-HYD,LOC-HSK"], ["03-19", "Gudi Padwa", "LOC-PUN"], ["05-01", "May Day", "ALL"], ["08-15", "Independence Day", "ALL"],
    ["10-02", "Gandhi Jayanti", "ALL"], ["11-01", "Kannada Rajyotsava", "LOC-BLR,LOC-KRM,LOC-HSK"], ["11-08", "Diwali", "ALL"],
  ],
  leaveTypes: COMMON_LEAVE,
  leaveAnnual: [["EL", 15, 21, "Monthly"], ["CL", 7, 7, "Annual"], ["SL", 7, 7, "Annual"], ["ML", 182, 182, "On eligibility"], ["PL", 7, 7, "On eligibility"], ["COFF", 0, 0, "On approval"]],
  loanProducts: [["Salary advance", 1, 6], ["Festival advance", 2, 10], ["Two-wheeler loan", 3, 24], ["Emergency loan", 4, 12]],
  monthly: COMMON_MONTHLY,
  forms: [["SE-REG", "Shops and Establishments registration certificate", "Karnataka Shops and Commercial Establishments Act", "KA", "LOC-KRM"],
    ["SE-REG", "Shops and Establishments registration certificate", "Maharashtra Shops and Establishments Act", "MH", "LOC-PUN"],
    ["SE-REG", "Shops and Establishments registration certificate", "Telangana Shops and Establishments Act", "TS", "LOC-HYD"],
    ["FA-LIC", "Factory licence (distribution centre)", "Factories Act 1948 / Karnataka Factories Rules", "KA", "LOC-HSK"],
    ["TRD-LIC", "Trade licence", "Karnataka Municipal Corporations Act", "KA", "LOC-BLR"], PF_REG("KA", "LOC-BLR")],
};

/** Management consultancy: practice pyramids, client-site and US / UK overlap shifts, contract subject-matter experts. */
const CONSULTING: Profile = {
  entity: { code: "LE-MERIDIAN", name: "Meridian Advisory Services Pvt. Ltd.", cin: "U70200MH2012PTC234567", registeredOffice: "Mumbai, Maharashtra", pan: "AANCM8816Q", pfCode: "MH/BAN/0192245", gstin: "27AANCM8816Q1ZX", financialYear: "Apr-Mar" },
  locations: [
    { code: "LOC-BLR", name: "Bengaluru Delivery Centre", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Office", pin: "560071", weight: 30, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "BLR" },
    { code: "LOC-MUM", name: "Mumbai Head Office", city: "Mumbai", state: "Maharashtra", stateCode: "MH", type: "Office", pin: "400013", weight: 30, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "HO" },
    { code: "LOC-HYD", name: "Hyderabad Analytics Centre", city: "Hyderabad", state: "Telangana", stateCode: "TS", type: "Office", pin: "500081", weight: 20, ptSet: "TS-PT-Slab-2026", lwfSet: "TS-LWF", payrollGroup: "HYD" },
    { code: "LOC-PUN", name: "Pune Client Delivery Centre", city: "Pune", state: "Maharashtra", stateCode: "MH", type: "Office", pin: "411006", weight: 12, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "HO" },
    { code: "LOC-REM", name: "Client site / Remote (India)", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Remote", pin: "560071", weight: 8, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "BLR" },
  ],
  designations: [
    { code: "DES-MP", title: "Managing Partner", rank: 100 }, { code: "DES-PTR", title: "Partner", rank: 92 }, { code: "DES-DIR", title: "Director", rank: 85 },
    { code: "DES-AD", title: "Associate Director", rank: 75 }, { code: "DES-SMG", title: "Senior Manager", rank: 66 }, { code: "DES-MGR", title: "Engagement Manager", rank: 58 },
    { code: "DES-SCN", title: "Senior Consultant", rank: 46 }, { code: "DES-CON", title: "Consultant", rank: 36 }, { code: "DES-ACN", title: "Associate Consultant", rank: 26 },
    { code: "DES-ANL", title: "Business Analyst", rank: 18 }, { code: "DES-INT", title: "Summer Associate", rank: 10, workerClass: "WC-INT" },
    { code: "DES-SME", title: "Contract Subject-Matter Expert", rank: 50, workerClass: "WC-FTC" }, { code: "DES-RSA", title: "Research Associate", rank: 22 },
    { code: "DES-KMS", title: "Knowledge Manager", rank: 44 }, { code: "DES-BDM", title: "Business Development Manager", rank: 52 }, { code: "DES-PMO", title: "PMO Lead", rank: 48 },
    { code: "DES-ACC", title: "Accountant", rank: 30 }, { code: "DES-FNM", title: "Finance Manager", rank: 56 }, { code: "DES-HRE", title: "HR Executive", rank: 26 },
    { code: "DES-HRB", title: "HR Business Partner", rank: 46 }, { code: "DES-HRM", title: "HR Manager", rank: 56 }, { code: "DES-ITA", title: "IT Administrator", rank: 30 },
  ],
  departments: [
    { code: "OU-810", name: "Strategy & Transformation", weight: 22, ladder: [["DES-ANL", 25], ["DES-ACN", 25], ["DES-CON", 20], ["DES-SCN", 14], ["DES-MGR", 8], ["DES-SMG", 4], ["DES-AD", 2], ["DES-INT", 2]] },
    { code: "OU-820", name: "Technology Consulting", weight: 22, ladder: [["DES-ANL", 22], ["DES-ACN", 25], ["DES-CON", 20], ["DES-SCN", 14], ["DES-MGR", 8], ["DES-SME", 6], ["DES-SMG", 3], ["DES-DIR", 2]] },
    { code: "OU-830", name: "Risk & Regulatory Advisory", weight: 14, ladder: [["DES-ANL", 30], ["DES-CON", 30], ["DES-SCN", 20], ["DES-MGR", 15], ["DES-DIR", 5]], locations: ["LOC-MUM", "LOC-BLR"] },
    { code: "OU-840", name: "People & Organisation Advisory", weight: 8, ladder: [["DES-ACN", 40], ["DES-CON", 35], ["DES-MGR", 25]], locations: ["LOC-MUM", "LOC-PUN"] },
    { code: "OU-850", name: "Research & Knowledge", weight: 6, ladder: [["DES-RSA", 60], ["DES-KMS", 40]], locations: ["LOC-BLR", "LOC-HYD"] },
    { code: "OU-860", name: "Business Development", weight: 5, ladder: [["DES-BDM", 100]], locations: ["LOC-MUM"] },
    { code: "OU-870", name: "Delivery Excellence (PMO)", weight: 4, ladder: [["DES-PMO", 100]], locations: ["LOC-BLR"] },
    { code: "OU-880", name: "Finance & Accounts", weight: 4, ladder: [["DES-ACC", 70], ["DES-FNM", 30]], locations: ["LOC-MUM"] },
    { code: "OU-890", name: "Human Resources", weight: 4, ladder: [["DES-HRE", 40], ["DES-HRB", 40], ["DES-HRM", 20]], locations: ["LOC-MUM", "LOC-BLR"] },
    { code: "OU-900", name: "Information Technology", weight: 3, ladder: [["DES-ITA", 100]], locations: ["LOC-BLR"] },
  ],
  executives: ["DES-MP", "DES-PTR"],
  shifts: [
    { code: "SH-GEN", name: "General shift 09:30-18:30", group: "GENERAL", start: "09:30", end: "18:30", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-FLX", name: "Flexi shift 10:00-19:00 (core 11:00-16:00)", group: "FLEXI", start: "10:00", end: "19:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-CLN", name: "Client-site shift 09:00-18:00", group: "CLIENT", start: "09:00", end: "18:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "N" },
    { code: "SH-UK", name: "UK overlap 11:30-20:30", group: "GLOBAL", start: "11:30", end: "20:30", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-US", name: "US overlap 13:00-22:00", group: "GLOBAL", start: "13:00", end: "22:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
  ],
  shiftsOf: { "OU-810": ["SH-CLN", "SH-UK"], "OU-820": ["SH-FLX", "SH-US"], "OU-830": ["SH-CLN", "SH-UK"] },
  defaultShift: "SH-GEN",
  holidays: [
    ["01-26", "Republic Day", "ALL"], ["03-04", "Holi", "ALL"], ["03-19", "Gudi Padwa", "LOC-MUM,LOC-PUN"], ["03-19", "Ugadi", "LOC-BLR,LOC-HYD,LOC-REM"], ["04-03", "Good Friday", "ALL"],
    ["05-01", "Maharashtra Day / May Day", "ALL"], ["08-15", "Independence Day", "ALL"], ["09-14", "Ganesh Chaturthi", "ALL"], ["10-02", "Gandhi Jayanti", "ALL"], ["10-20", "Dussehra", "ALL"],
    ["11-08", "Diwali", "ALL"], ["12-25", "Christmas", "ALL"],
  ],
  leaveTypes: COMMON_LEAVE,
  leaveAnnual: [["EL", 21, 27, "Monthly"], ["CL", 8, 8, "Annual"], ["SL", 10, 10, "Annual"], ["ML", 182, 182, "On eligibility"], ["PL", 10, 10, "On eligibility"], ["COFF", 0, 0, "On approval"]],
  loanProducts: [["Salary advance", 1, 6], ["Laptop and device loan", 2, 12], ["Relocation advance", 3, 12], ["Certification sponsorship loan", 4, 24]],
  monthly: COMMON_MONTHLY,
  forms: [["SE-REG", "Shops and Establishments registration certificate", "Maharashtra Shops and Establishments Act", "MH", "LOC-MUM"],
    ["SE-REG", "Shops and Establishments registration certificate", "Karnataka Shops and Commercial Establishments Act", "KA", "LOC-BLR"],
    ["SE-REG", "Shops and Establishments registration certificate", "Telangana Shops and Establishments Act", "TS", "LOC-HYD"], PF_REG("MH", "LOC-MUM")],
};

type Mapped = { kind: "mapped"; industry: Industry; slug: string; domain: string; entityCode: string; label: string };
type Created = { kind: "new"; industry: Industry; slug: string; domain: string; name: string; label: string; profileKey: string; profile: Profile };
type Plan = Mapped | Created;

/** Industry -> company. Mapped companies already carry the industry's profile (tenant_settings.industry, loaded by seed:from-sheet). */
const PLANS: readonly Plan[] = [
  { kind: "mapped", industry: "it", slug: "nucleus-suite", domain: COMPANY_LOGIN_DOMAINS["nucleus-suite"]!, entityCode: "LE-NUCLEUS", label: "Software product company" },
  { kind: "mapped", industry: "bfsi", slug: "nucleus-hrms", domain: COMPANY_LOGIN_DOMAINS["nucleus-hrms"]!, entityCode: "LE-SAHYADRI", label: "Banking and financial services (BFSI)" },
  { kind: "mapped", industry: "manufacturing", slug: "vindhya-precision", domain: COMPANY_LOGIN_DOMAINS["vindhya-precision"]!, entityCode: "LE-01", label: "Manufacturing (precision components)" },
  { kind: "new", industry: "healthcare", slug: "sushrut-hospitals", domain: "sushruthospitals.com", name: HEALTHCARE.entity.name, label: "Healthcare (multispeciality hospitals)", profileKey: "healthcare", profile: HEALTHCARE },
  { kind: "new", industry: "retail", slug: "kanchan-retail", domain: "kanchanretail.com", name: RETAIL.entity.name, label: "Retail (omnichannel stores and distribution)", profileKey: "retail", profile: RETAIL },
  { kind: "new", industry: "consulting", slug: "meridian-advisory", domain: "meridianadvisory.com", name: CONSULTING.entity.name, label: "Professional services (management consulting)", profileKey: "consulting", profile: CONSULTING },
];

/** Role template -> first console (same mapping as scripts/seed/build-master-sheet.ts). */
const CONSOLE_OF_ROLE: Readonly<Record<string, string>> = {
  owner: "hr-operations-console", "hr-admin": "hr-operations-console", "hr-manager": "hr-operations-console", "payroll-admin": "payroll-control-room", "finance-approver": "payroll-control-room",
  manager: "manager-cockpit", employee: "employee-home", auditor: "nucleus-intelligence", "time-office": "attendance-intelligence", "it-admin": "nucleus-intelligence", "asset-admin": "hr-operations-console",
};
const ROLE_NAME: Readonly<Record<string, string>> = {
  owner: "Workspace Owner", "hr-admin": "HR Admin", "hr-manager": "HR Manager", "payroll-admin": "Payroll Admin", "finance-approver": "Finance Approver", manager: "Manager",
  employee: "Employee", auditor: "Auditor", "time-office": "Time Office", "it-admin": "IT Admin", "asset-admin": "Asset Admin",
};
/** One sign-in per role; the hint picks the linked employee's designation (load-logins.ts chooseEmployee). */
const LOGINS: ReadonlyArray<{ local: string; role: string; hint: string | null; purpose: string }> = [
  { local: "admin", role: "owner", hint: null, purpose: "Company administrator: every screen, settings, users and access of this company." },
  { local: "demo", role: "hr-manager", hint: null, purpose: "Demonstration login: HR approvals, policies, exits and the people dashboards." },
  { local: "hradmin", role: "hr-admin", hint: "HR Executive", purpose: "Day-to-day HR operations: employee records, leave and attendance corrections, onboarding." },
  { local: "hrmanager", role: "hr-manager", hint: "HR Manager|HR Business Partner", purpose: "HR approvals, policies, exits and the people dashboards." },
  { local: "payroll", role: "payroll-admin", hint: "Accountant", purpose: "Payroll runs: calculate, review variances and submit for approval." },
  { local: "finance", role: "finance-approver", hint: "Finance Manager", purpose: "Finance approval and posting of payroll and the journal." },
  { local: "manager", role: "manager", hint: null, purpose: "Own team: approvals, team calendar, manager cockpit (has direct reports)." },
  { local: "employee", role: "employee", hint: null, purpose: "Employee self-service: own profile, leave, attendance, payslips." },
  { local: "auditor", role: "auditor", hint: null, purpose: "Read-only audit view of records, approvals and statutory evidence." },
  { local: "timeoffice", role: "time-office", hint: null, purpose: "Attendance, shifts, regularisations and the time-office desk." },
  { local: "itadmin", role: "it-admin", hint: "IT Administrator", purpose: "IT administration: access, devices and integrations." },
  { local: "assets", role: "asset-admin", hint: null, purpose: "Asset catalogue, issue and recovery." },
];

const DRY = has("dry-run");
const ONLY = flag("industry");
const redact = (text: string) => text.replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>");

function companyRow(p: Created): Row {
  return { slug: p.slug, name: p.name, domain: p.domain, industry: p.label, demo: "Y", country: COMPANY_DEFAULTS.country, currency: COMPANY_DEFAULTS.currency, timezone: COMPANY_DEFAULTS.timezone,
    headcount: NEW_COMPANY_HEADCOUNT, profile: p.profileKey, owner_email: OWNER_EMAIL, legal_name: p.name, entity: null };
}

function settingRows(slug: string): Row[] {
  return [
    ["headcount", String(NEW_COMPANY_HEADCOUNT), "Employees the company is expected to have."], ["history_months", String(DEFAULT_HISTORY_MONTHS), "Calendar months of attendance, leave and payroll history."],
    ["attrition_quarters", String(DEFAULT_ATTRITION_QUARTERS), "Quarters of exits (the current quarter counts as one)."], ["attrition_rate", String(DEFAULT_ATTRITION_RATE), "Yearly attrition as a share of headcount."],
    ["attendance_presence_rate", String(DEFAULT_PRESENCE_RATE), "Share of working days marked present."], ["random_seed", String(DEFAULT_SEED), "Seed of the deterministic random generator."],
    ["company_timezone", COMPANY_DEFAULTS.timezone, "Timezone for locations without one."],
  ].map(([key, value, desc]) => ({ company: slug, key: key!, value: value!, desc: desc! }));
}

function loginRows(p: Created): Row[] {
  return LOGINS.map((l) => ({
    company: p.slug, email: `${l.local}@${p.domain}`, display_name: `${ROLE_NAME[l.role] ?? l.role} (${l.local}) - ${p.name}`, role_code: l.role, role_name: ROLE_NAME[l.role] ?? l.role,
    default_console: CONSOLE_OF_ROLE[l.role] ?? "employee-home", what_to_test: l.purpose, password_source: DEMO_PASSWORD_SOURCE, linked_employee: null, designation_hint: l.hint,
  }));
}

/** Master-sheet tabs of the new industry companies, normalised and validated exactly as the sheet reader does. */
function buildSheet(plans: readonly Created[], today: string): { tabs: Record<string, Row[]>; errors: string[] } {
  const perCompany: ProfileTabs[] = plans.map((p) => {
    const tabs = expandSoftware(p.slug, NEW_COMPANY_HEADCOUNT, today, p.name, p.profile);
    return { ...tabs, ...expandSoftwareScenarios(p.slug, tabs, today), "19_volume_settings": settingRows(p.slug), "20_demo_logins": loginRows(p) };
  });
  const tabs: Record<string, Row[]> = {};
  const errors: string[] = [];
  for (const tab of TABS) {
    const source = tab.name === "00_companies" ? plans.map(companyRow) : perCompany.flatMap((t) => t[tab.name] ?? []);
    const schema = rowSchema(tab);
    tabs[tab.name] = source.map((raw, i) => {
      const row: Row = {};
      for (const c of tab.cols) { const v = normaliseCell(raw[c.name] ?? null, c.type); row[c.name] = v === undefined ? String(raw[c.name]) : v; }
      const parsed = schema.safeParse(row);
      if (!parsed.success) errors.push(...parsed.error.issues.map((issue) => `${tab.name} row ${i + 1} ${String(issue.path[0] ?? "-")}: ${issue.message}`));
      return row;
    });
  }
  return { tabs, errors };
}

function writeSheet(tabs: Record<string, Row[]>, path: string): void {
  const book = XLSX.utils.book_new();
  for (const tab of TABS) {
    const aoa: unknown[][] = [tab.cols.map((c) => c.name), tab.cols.map((c) => c.desc)];
    for (const r of tabs[tab.name] ?? []) aoa.push(tab.cols.map((c) => r[c.name] ?? null));
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(aoa), tab.name);
  }
  XLSX.writeFile(book, path);
}

/** Runs an existing seed script as a child process (output streamed, URLs never printed by those scripts). */
function run(label: string, args: string[]): void {
  console.info(`\n[industries] ${label}`);
  const result = spawnSync("npx", args, { encoding: "utf8", env: process.env, timeout: CHILD_TIMEOUT_MS, maxBuffer: 256 * 1024 * 1024 });
  const lines = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.split("\n").filter((l) => l.trim() && !noise(l));
  for (const line of lines.slice(-60)) console.info(`  ${redact(line)}`);
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status ?? "timeout"}).`);
}

type Counts = { employees: number; attendance_days: number; leave_requests: number; payroll_runs: number; timesheets: number; internal_postings: number; internal_applications: number; statutory_dues: number; challans: number };
const COUNTS_SQL = `select
  (select count(*) from employees where tenant_id = $1)::int employees,
  (select count(*) from attendance_days where tenant_id = $1)::int attendance_days,
  (select count(*) from leave_requests where tenant_id = $1)::int leave_requests,
  (select count(*) from payroll_runs where tenant_id = $1)::int payroll_runs,
  (select count(*) from hrms_operation_records where tenant_id = $1 and resource = 'timesheets')::int timesheets,
  (select count(*) from requisitions where tenant_id = $1 and attributes ? 'internal_posting')::int internal_postings,
  (select count(*) from vp_feature_records where tenant_id = $1 and kind = 'internal_job_application')::int internal_applications,
  (select count(*) from compliance_calendar_items where tenant_id = $1 and attributes ? 'head')::int statutory_dues,
  (select count(*) from vp_feature_records where tenant_id = $1 and kind = 'statutory_challan')::int challans`;

async function main(): Promise<void> {
  if (ONLY && !(INDUSTRIES as readonly string[]).includes(ONLY)) throw new Error(`--industry must be one of ${INDUSTRIES.join(", ")}.`);
  const url = migrationUrl();
  const problem = targetProblem(url, process.env, has("i-know"));
  const target = describeFresh(url);
  console.info(`Target database: host=${target.host} database=${target.database}; mode ${DRY ? "dry run" : "APPLY"}`);
  if (problem) throw new Error(problem);
  const plans = PLANS.filter((p) => !ONLY || p.industry === ONLY);
  const pool = openPool(url, DRY, 2);
  const tenantOf = async (slug: string) => (await pool.query<{ id: string }>("select id::text from tenants where slug = $1", [slug])).rows[0]?.id;
  const countsOf = async (id: string) => (await tenantTx(pool, id, false, (db) => db.query<Counts>(COUNTS_SQL, [id]))).rows[0]!;
  const dir = mkdtempSync(join(tmpdir(), "nucleus-industries-"));
  try {
    const owner = (await pool.query("select 1 from \"user\" where lower(email) = $1", [OWNER_EMAIL])).rowCount;
    if (!owner) throw new Error(`The owner user ${OWNER_EMAIL} does not exist; it is never invented here.`);
    const today = new Date().toISOString().slice(0, 10);
    const created = PLANS.filter((p): p is Created => p.kind === "new");
    const sheet = buildSheet(created, today);
    if (sheet.errors.length) throw new Error(`Profile sheet is invalid:\n- ${sheet.errors.slice(0, 50).join("\n- ")}`);
    const sheetPath = join(dir, "industries.xlsx");
    writeSheet(sheet.tabs, sheetPath);
    console.info(`Industry profiles expanded: ${Object.entries(sheet.tabs).filter(([, r]) => r.length).map(([t, r]) => `${t} ${r.length}`).join(", ")}`);

    const missing = plans.filter((p) => p.kind === "new");
    const newOnes: Created[] = [];
    for (const p of missing) if (p.kind === "new" && !(await tenantOf(p.slug))) newOnes.push(p);
    const password = process.env[PASSWORD_ENV];
    if (!DRY && newOnes.length && (!password || password.length < PASSWORD_MIN_LENGTH)) {
      throw new Error(`${PASSWORD_ENV} must be set (at least ${PASSWORD_MIN_LENGTH} characters) to create the demo logins of ${newOnes.map((p) => p.slug).join(", ")}.`);
    }

    for (const p of plans) {
      console.info(`\n=== ${p.industry}: ${p.slug} (${p.kind === "new" ? "industry company from profile" : "mapped existing company"}) ===`);
      if (p.kind === "new") {
        // seed:from-sheet creates the company if missing (seed:company), then master data, workforce, scenarios, logins and the volume phase.
        run(`load ${p.slug} from the industry profile sheet`, ["tsx", "--conditions=react-server", "scripts/seed/from-sheet.ts", "--sheet", sheetPath, "--tenant", p.slug,
          ...(DRY ? [] : ["--apply"]), ...(has("i-know") ? ["--i-know"] : [])]);
        continue;
      }
      const id = await tenantOf(p.slug);
      if (!id) throw new Error(`Mapped company ${p.slug} does not exist (run npm run seed:from-sheet first).`);
      const before = await countsOf(id);
      const needsVolume = before.payroll_runs < HISTORY_PAYROLL_RUNS || before.internal_applications === 0;
      console.info(`  ${needsVolume ? "no operating history yet: running the volume phase" : "operating history present: volume phase not needed"} (payroll runs ${before.payroll_runs}, internal applications ${before.internal_applications})`);
      if (needsVolume && !DRY) run(`volume phase for ${p.slug}`, ["tsx", "--conditions=react-server", "scripts/demo/seed-volume.ts", "--tenant", p.slug, "--apply", "--email-domain", p.domain, ...(has("i-know") ? ["--i-know"] : [])]);
    }

    if (!DRY) {
      run("operational records and timesheets (every company; idempotent)", ["tsx", "scripts/demo/seed-operational-records.ts", "--apply"]);
      run("travel and expense desk (every company; idempotent)", ["tsx", "scripts/demo/seed-travel-expense.ts", "--apply"]);
      // Tidy the new companies and label each company's own legal entity with its industry.
      for (const p of plans) {
        const id = await tenantOf(p.slug);
        if (!id) continue;
        const entityCode = p.kind === "new" ? p.profile.entity.code : p.entityCode;
        const result = await tenantTx(pool, id, true, async (db) => {
          const labelled = (await db.query(`update legal_entities set industry = $3, updated_at = now() where tenant_id = $1 and code = $2 and industry is distinct from $3`, [id, entityCode, p.label])).rowCount ?? 0;
          // The generator adds its own department vocabulary before the profile redistributes everyone; the empty leftovers are archived (never deleted).
          const archived = p.kind !== "new" ? 0 : (await db.query(`update departments d set record_status = 'archived', updated_at = now()
              where d.tenant_id = $1 and coalesce(d.record_status, 'active') <> 'archived' and not (d.attributes->>'code' = any($2::text[]))
                and not exists (select 1 from employees e where e.tenant_id = d.tenant_id and e.department = d.attributes->>'code')
                and not exists (select 1 from requisitions r where r.tenant_id = d.tenant_id and r.attributes->>'department' = d.attributes->>'code')`,
            [id, ["OU-100", ...p.profile.departments.map((d) => d.code)]])).rowCount ?? 0;
          return { labelled, archived };
        });
        console.info(`  ${p.slug}: legal entity industry labelled ${result.labelled}; empty generator departments archived ${result.archived}`);
      }
    }

    const report: Array<Record<string, string | number>> = [];
    for (const p of plans) {
      const id = await tenantOf(p.slug);
      const name = id ? (await pool.query<{ name: string }>("select name from tenants where id = $1", [id])).rows[0]!.name : "(not created: dry run)";
      const c = id ? await countsOf(id) : undefined;
      report.push({ industry: p.industry, company: name, slug: p.slug, employees: c?.employees ?? 0, attendance: c?.attendance_days ?? 0, leave: c?.leave_requests ?? 0, payroll_runs: c?.payroll_runs ?? 0,
        timesheets: c?.timesheets ?? 0, internal_jobs: c?.internal_postings ?? 0, ijp_applications: c?.internal_applications ?? 0, statutory_dues: c?.statutory_dues ?? 0, challans: c?.challans ?? 0 });
    }
    console.info("\nPer-industry row counts");
    printTable(report);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(redact(error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
