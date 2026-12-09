/**
 * Sector profiles beside SOFTWARE (profiles.ts): the same compact definition shape, expanded by `expandSoftware` with the
 * profile passed in. Each company is an independent tenant with its own statutory identity; nothing is shared.
 *
 * BFSI: Shops & Establishment, branch network, maker-checker roles, RBI/KYC compliance, Saturday branch shifts.
 * LOGISTICS: warehouses under the Factories Act / S&E, drivers and loaders on rotating shifts with overtime, night shifts.
 */
import { SOFTWARE } from "./profiles";

type Profile = typeof SOFTWARE;

const COMMON_LEAVE = SOFTWARE.leaveTypes;
const COMMON_MONTHLY = SOFTWARE.monthly;

export const BFSI: Profile = {
  entity: { code: "LE-SAHYADRI", name: "Sahyadri Finserv Pvt. Ltd.", cin: "U65921MH2018PTC309114", registeredOffice: "Pune, Maharashtra", pan: "AAJCS4417L", pfCode: "MH/PUN/0211458", gstin: "27AAJCS4417L1ZQ", financialYear: "Apr-Mar" },
  locations: [
    { code: "LOC-PUN", name: "Pune Head Office", city: "Pune", state: "Maharashtra", stateCode: "MH", type: "Office", pin: "411001", weight: 34, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "HO" },
    { code: "LOC-MUM", name: "Mumbai Fort Branch", city: "Mumbai", state: "Maharashtra", stateCode: "MH", type: "Branch", pin: "400001", weight: 24, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "MUM" },
    { code: "LOC-NSK", name: "Nashik Branch", city: "Nashik", state: "Maharashtra", stateCode: "MH", type: "Branch", pin: "422001", weight: 14, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "NSK" },
    { code: "LOC-BLR", name: "Bengaluru Branch", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Branch", pin: "560001", weight: 16, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "BLR" },
    { code: "LOC-OPS", name: "Pune Operations Centre", city: "Pune", state: "Maharashtra", stateCode: "MH", type: "Office", pin: "411014", weight: 12, ptSet: "MH-PT-Slab-2026", lwfSet: "MH-LWF", payrollGroup: "HO" },
  ],
  designations: [
    { code: "DES-MD", title: "Managing Director & CEO", rank: 100 }, { code: "DES-CFO", title: "Chief Financial Officer", rank: 96 },
    { code: "DES-CRO", title: "Chief Risk Officer", rank: 94 }, { code: "DES-ZH", title: "Zonal Head", rank: 85 }, { code: "DES-BM", title: "Branch Manager", rank: 70 },
    { code: "DES-ABM", title: "Assistant Branch Manager", rank: 58 }, { code: "DES-RM", title: "Relationship Manager", rank: 48 }, { code: "DES-SRM", title: "Senior Relationship Manager", rank: 56 },
    { code: "DES-CSO", title: "Customer Service Officer", rank: 26 }, { code: "DES-TLR", title: "Teller / Cashier", rank: 22 }, { code: "DES-CRA", title: "Credit Analyst", rank: 40 },
    { code: "DES-SCA", title: "Senior Credit Analyst", rank: 52 }, { code: "DES-CRM", title: "Credit Manager", rank: 62 }, { code: "DES-COL", title: "Collections Officer", rank: 28 },
    { code: "DES-CLM", title: "Collections Manager", rank: 55 }, { code: "DES-KYC", title: "KYC Analyst", rank: 26 }, { code: "DES-OPS", title: "Operations Executive", rank: 24 },
    { code: "DES-OPM", title: "Operations Manager", rank: 58 }, { code: "DES-CMP", title: "Compliance Officer", rank: 44 }, { code: "DES-AML", title: "AML Analyst", rank: 38 },
    { code: "DES-RSK", title: "Risk Analyst", rank: 40 }, { code: "DES-IAD", title: "Internal Auditor", rank: 46 }, { code: "DES-ACC", title: "Accountant", rank: 30 },
    { code: "DES-FNM", title: "Finance Manager", rank: 56 }, { code: "DES-TRS", title: "Treasury Dealer", rank: 50 }, { code: "DES-HRE", title: "HR Executive", rank: 26 },
    { code: "DES-HRB", title: "HR Business Partner", rank: 46 }, { code: "DES-HRM", title: "HR Manager", rank: 56 }, { code: "DES-ITA", title: "IT Administrator", rank: 30 },
    { code: "DES-ISO", title: "Information Security Officer", rank: 54 }, { code: "DES-TRN", title: "Management Trainee", rank: 12, workerClass: "WC-INT" },
    { code: "DES-FOS", title: "Field Sales Executive (contract)", rank: 20, workerClass: "WC-FTC" },
  ],
  departments: [
    { code: "OU-310", name: "Retail Banking", weight: 26, ladder: [["DES-CSO", 30], ["DES-TLR", 22], ["DES-RM", 22], ["DES-SRM", 10], ["DES-ABM", 6], ["DES-BM", 6], ["DES-FOS", 4]] },
    { code: "OU-320", name: "Credit & Underwriting", weight: 14, ladder: [["DES-CRA", 45], ["DES-SCA", 30], ["DES-CRM", 15], ["DES-TRN", 10]], locations: ["LOC-PUN", "LOC-MUM", "LOC-OPS"] },
    { code: "OU-330", name: "Collections & Recovery", weight: 12, ladder: [["DES-COL", 75], ["DES-CLM", 25]] },
    { code: "OU-340", name: "Branch Operations & KYC", weight: 14, ladder: [["DES-KYC", 40], ["DES-OPS", 45], ["DES-OPM", 15]] },
    { code: "OU-350", name: "Risk Management", weight: 6, ladder: [["DES-RSK", 70], ["DES-CRM", 30]], locations: ["LOC-PUN"] },
    { code: "OU-360", name: "Compliance & AML", weight: 6, ladder: [["DES-AML", 55], ["DES-CMP", 45]], locations: ["LOC-PUN", "LOC-MUM"] },
    { code: "OU-370", name: "Treasury", weight: 3, ladder: [["DES-TRS", 80], ["DES-FNM", 20]], locations: ["LOC-MUM"] },
    { code: "OU-380", name: "Internal Audit", weight: 3, ladder: [["DES-IAD", 100]], locations: ["LOC-PUN"] },
    { code: "OU-390", name: "Finance & Accounts", weight: 5, ladder: [["DES-ACC", 70], ["DES-FNM", 30]], locations: ["LOC-PUN"] },
    { code: "OU-400", name: "Human Resources", weight: 4, ladder: [["DES-HRE", 40], ["DES-HRB", 40], ["DES-HRM", 20]], locations: ["LOC-PUN"] },
    { code: "OU-410", name: "Information Technology & Security", weight: 7, ladder: [["DES-ITA", 70], ["DES-ISO", 30]], locations: ["LOC-PUN", "LOC-OPS"] },
  ],
  executives: ["DES-MD", "DES-CFO", "DES-CRO"],
  shifts: [
    { code: "SH-BR", name: "Branch shift 09:30-17:30", group: "BRANCH", start: "09:30", end: "17:30", minutes: 480, brk: 45, cross: "N", half: 420, absent: 240, ot: 0, auto: "Y" },
    { code: "SH-BRS", name: "Branch Saturday 09:30-14:00", group: "BRANCH", start: "09:30", end: "14:00", minutes: 270, brk: 0, cross: "N", half: 240, absent: 120, ot: 0, auto: "Y" },
    { code: "SH-HO", name: "Head office 09:00-18:00", group: "GENERAL", start: "09:00", end: "18:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-OPS", name: "Operations centre 08:00-17:00", group: "OPERATIONS", start: "08:00", end: "17:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
    { code: "SH-COL", name: "Collections field 10:00-19:00", group: "FIELD", start: "10:00", end: "19:00", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "N" },
  ],
  shiftsOf: { "OU-310": ["SH-BR", "SH-BRS"], "OU-340": ["SH-OPS", "SH-BR"], "OU-330": ["SH-COL"], "OU-370": ["SH-HO"] },
  defaultShift: "SH-HO",
  holidays: [
    ["01-26", "Republic Day", "ALL"], ["03-04", "Holi", "ALL"], ["03-19", "Gudi Padwa", "LOC-PUN,LOC-MUM,LOC-NSK,LOC-OPS"], ["04-01", "Annual bank closing", "ALL"],
    ["04-03", "Good Friday", "ALL"], ["05-01", "Maharashtra Day", "LOC-PUN,LOC-MUM,LOC-NSK,LOC-OPS"], ["08-15", "Independence Day", "ALL"], ["09-14", "Ganesh Chaturthi", "ALL"],
    ["10-02", "Gandhi Jayanti", "ALL"], ["10-20", "Dussehra", "ALL"], ["11-01", "Kannada Rajyotsava", "LOC-BLR"], ["11-08", "Diwali (Lakshmi Puja)", "ALL"], ["12-25", "Christmas", "ALL"],
  ],
  leaveTypes: COMMON_LEAVE,
  leaveAnnual: [["EL", 30, 30, "Monthly"], ["CL", 10, 10, "Annual"], ["SL", 10, 10, "Annual"], ["ML", 182, 182, "On eligibility"], ["PL", 15, 15, "On eligibility"], ["COFF", 0, 0, "On approval"]],
  loanProducts: [["Staff housing loan", 1, 240], ["Staff vehicle loan", 2, 60], ["Festival advance", 3, 10], ["Staff personal loan", 4, 36]],
  monthly: COMMON_MONTHLY,
  forms: [["SE-REG", "Shops and Establishments registration certificate", "Maharashtra Shops and Establishments Act", "MH", "LOC-PUN"],
    ["SE-BRN", "Shops and Establishments registration certificate (Mumbai branch)", "Maharashtra Shops and Establishments Act", "MH", "LOC-MUM"],
    ["SE-REG", "Shops and Establishments registration certificate", "Karnataka Shops and Commercial Establishments Act", "KA", "LOC-BLR"],
    ["PF-REG", "PF establishment code allotment", "EPF Act", "MH", "LOC-PUN"]],
};

export const LOGISTICS: Profile = {
  entity: { code: "LE-KAVERI", name: "Kaveri Logistics & Warehousing Pvt. Ltd.", cin: "U63030TN2016PTC111827", registeredOffice: "Chennai, Tamil Nadu", pan: "AAFCK8823D", pfCode: "TN/MAS/0144276", gstin: "33AAFCK8823D1ZK", financialYear: "Apr-Mar" },
  locations: [
    { code: "LOC-CHN", name: "Chennai Head Office", city: "Chennai", state: "Tamil Nadu", stateCode: "TN", type: "Office", pin: "600032", weight: 14, ptSet: "TN-PT-Slab-2026", lwfSet: "TN-LWF", payrollGroup: "HO" },
    { code: "LOC-SRP", name: "Sriperumbudur Warehouse", city: "Sriperumbudur", state: "Tamil Nadu", stateCode: "TN", type: "Warehouse", pin: "602105", weight: 36, ptSet: "TN-PT-Slab-2026", lwfSet: "TN-LWF", payrollGroup: "WH" },
    { code: "LOC-HSR", name: "Hosur Cross-dock", city: "Hosur", state: "Tamil Nadu", stateCode: "TN", type: "Warehouse", pin: "635109", weight: 22, ptSet: "TN-PT-Slab-2026", lwfSet: "TN-LWF", payrollGroup: "WH" },
    { code: "LOC-BLR", name: "Bengaluru Fleet Depot", city: "Bengaluru", state: "Karnataka", stateCode: "KA", type: "Depot", pin: "562123", weight: 28, ptSet: "KA-PT-Slab-2026", lwfSet: "KA-LWF", payrollGroup: "DEPOT" },
  ],
  designations: [
    { code: "DES-CEO", title: "Chief Executive Officer", rank: 100 }, { code: "DES-COO", title: "Chief Operating Officer", rank: 96 },
    { code: "DES-RGM", title: "Regional Manager", rank: 85 }, { code: "DES-WHM", title: "Warehouse Manager", rank: 66 }, { code: "DES-SFM", title: "Shift Manager", rank: 52 },
    { code: "DES-SUP", title: "Warehouse Supervisor", rank: 40 }, { code: "DES-INV", title: "Inventory Controller", rank: 34 }, { code: "DES-PKR", title: "Picker / Packer", rank: 12, workerClass: "WC-FTC" },
    { code: "DES-LDR", title: "Loader", rank: 10, workerClass: "WC-FTC" }, { code: "DES-FLO", title: "Forklift Operator", rank: 18 }, { code: "DES-DRV", title: "Heavy Vehicle Driver", rank: 20 },
    { code: "DES-LCV", title: "LCV Driver", rank: 16 }, { code: "DES-FLM", title: "Fleet Manager", rank: 58 }, { code: "DES-FLC", title: "Fleet Coordinator", rank: 30 },
    { code: "DES-DSP", title: "Dispatch Executive", rank: 24 }, { code: "DES-TRP", title: "Transport Planner", rank: 38 }, { code: "DES-MNT", title: "Maintenance Technician", rank: 22 },
    { code: "DES-MNE", title: "Maintenance Engineer", rank: 40 }, { code: "DES-EHS", title: "EHS Officer", rank: 40 }, { code: "DES-CSE", title: "Customer Service Executive", rank: 22 },
    { code: "DES-KAM", title: "Key Account Manager", rank: 50 }, { code: "DES-ACC", title: "Accountant", rank: 30 }, { code: "DES-FNM", title: "Finance Manager", rank: 56 },
    { code: "DES-HRE", title: "HR Executive", rank: 26 }, { code: "DES-HRM", title: "HR Manager", rank: 56 }, { code: "DES-ITA", title: "IT Administrator", rank: 30 },
    { code: "DES-SEC", title: "Security Guard", rank: 8, workerClass: "WC-FTC" }, { code: "DES-TRN", title: "Graduate Trainee", rank: 12, workerClass: "WC-INT" },
  ],
  departments: [
    { code: "OU-510", name: "Warehouse Operations", weight: 34, ladder: [["DES-PKR", 40], ["DES-LDR", 22], ["DES-FLO", 12], ["DES-INV", 8], ["DES-SUP", 10], ["DES-SFM", 5], ["DES-WHM", 3]], locations: ["LOC-SRP", "LOC-HSR"] },
    { code: "OU-520", name: "Fleet & Transport", weight: 26, ladder: [["DES-DRV", 45], ["DES-LCV", 30], ["DES-FLC", 12], ["DES-TRP", 8], ["DES-FLM", 5]], locations: ["LOC-BLR", "LOC-SRP"] },
    { code: "OU-530", name: "Dispatch & Customer Service", weight: 10, ladder: [["DES-DSP", 55], ["DES-CSE", 35], ["DES-KAM", 10]] },
    { code: "OU-540", name: "Maintenance", weight: 7, ladder: [["DES-MNT", 75], ["DES-MNE", 25]], locations: ["LOC-BLR", "LOC-SRP"] },
    { code: "OU-550", name: "Environment, Health & Safety", weight: 4, ladder: [["DES-EHS", 70], ["DES-SEC", 30]], locations: ["LOC-SRP", "LOC-HSR"] },
    { code: "OU-560", name: "Security", weight: 6, ladder: [["DES-SEC", 100]], locations: ["LOC-SRP", "LOC-HSR", "LOC-BLR"] },
    { code: "OU-570", name: "Finance & Accounts", weight: 5, ladder: [["DES-ACC", 70], ["DES-FNM", 30]], locations: ["LOC-CHN"] },
    { code: "OU-580", name: "Human Resources", weight: 4, ladder: [["DES-HRE", 65], ["DES-HRM", 35]], locations: ["LOC-CHN", "LOC-SRP"] },
    { code: "OU-590", name: "Information Technology", weight: 2, ladder: [["DES-ITA", 100]], locations: ["LOC-CHN"] },
    { code: "OU-600", name: "Regional Management", weight: 2, ladder: [["DES-RGM", 60], ["DES-TRN", 40]], locations: ["LOC-CHN"] },
  ],
  executives: ["DES-CEO", "DES-COO"],
  shifts: [
    { code: "SH-A", name: "Shift A 06:00-14:00", group: "ROTATING", start: "06:00", end: "14:00", minutes: 480, brk: 30, cross: "N", half: 420, absent: 240, ot: 1, auto: "Y" },
    { code: "SH-B", name: "Shift B 14:00-22:00", group: "ROTATING", start: "14:00", end: "22:00", minutes: 480, brk: 30, cross: "N", half: 420, absent: 240, ot: 1, auto: "Y" },
    { code: "SH-C", name: "Shift C 22:00-06:00", group: "ROTATING", start: "22:00", end: "06:00", minutes: 480, brk: 30, cross: "Y", half: 420, absent: 240, ot: 1, auto: "N" },
    { code: "SH-DRV", name: "Driver duty 07:00-19:00", group: "FIELD", start: "07:00", end: "19:00", minutes: 720, brk: 60, cross: "N", half: 480, absent: 300, ot: 1, auto: "N" },
    { code: "SH-GEN", name: "General shift 09:30-18:30", group: "GENERAL", start: "09:30", end: "18:30", minutes: 540, brk: 60, cross: "N", half: 450, absent: 270, ot: 0, auto: "Y" },
  ],
  shiftsOf: { "OU-510": ["SH-A", "SH-B", "SH-C"], "OU-520": ["SH-DRV"], "OU-540": ["SH-A", "SH-B"], "OU-550": ["SH-A", "SH-B", "SH-C"], "OU-560": ["SH-A", "SH-B", "SH-C"] },
  defaultShift: "SH-GEN",
  holidays: [
    ["01-14", "Pongal", "LOC-CHN,LOC-SRP,LOC-HSR"], ["01-26", "Republic Day", "ALL"], ["04-14", "Tamil New Year", "LOC-CHN,LOC-SRP,LOC-HSR"], ["05-01", "May Day", "ALL"],
    ["08-15", "Independence Day", "ALL"], ["09-14", "Ganesh Chaturthi", "LOC-BLR"], ["10-02", "Gandhi Jayanti", "ALL"], ["10-20", "Ayudha Pooja", "ALL"],
    ["11-01", "Kannada Rajyotsava", "LOC-BLR"], ["11-08", "Deepavali", "ALL"], ["12-25", "Christmas", "ALL"],
  ],
  leaveTypes: COMMON_LEAVE,
  leaveAnnual: [["EL", 15, 18, "Monthly"], ["CL", 7, 7, "Annual"], ["SL", 7, 7, "Annual"], ["ML", 182, 182, "On eligibility"], ["PL", 7, 7, "On eligibility"], ["COFF", 0, 0, "On approval"]],
  loanProducts: [["Salary advance", 1, 6], ["Festival advance", 2, 10], ["Two-wheeler loan", 3, 24], ["Emergency loan", 4, 12]],
  monthly: COMMON_MONTHLY,
  forms: [["FA-LIC", "Factory licence (warehouse)", "Factories Act 1948 / Tamil Nadu Factories Rules", "TN", "LOC-SRP"],
    ["FA-XDK", "Factory licence (cross-dock)", "Factories Act 1948 / Tamil Nadu Factories Rules", "TN", "LOC-HSR"],
    ["SE-REG", "Shops and Establishments registration certificate", "Tamil Nadu Shops and Establishments Act", "TN", "LOC-CHN"],
    ["MTW-REG", "Motor Transport Workers registration", "Motor Transport Workers Act 1961", "KA", "LOC-BLR"],
    ["CLRA-LIC", "Contract labour licence", "Contract Labour (Regulation and Abolition) Act", "TN", "LOC-SRP"]],
};
