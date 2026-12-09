/**
 * Country master-data packs: the default vocabulary offered by the master-data creator (CLI and platform console).
 * This is seed data written to reference tables, not application logic; operators can edit every value before
 * generating, and screens read the generated rows from the database.
 */

export type CodeName = { code: string; name: string };
export type GradeDef = CodeName & { level: number };
export type LeaveTypeDef = CodeName & { annualDays: number; carryForward: number; paid: boolean };
export type PayComponentDef = CodeName & { kind: "earning" | "deduction" | "employer_contribution" };
export type HolidayDef = { monthDay: string; name: string };
export type LocationDef = CodeName & { city: string; state: string };

export type CountryPack = {
  country: string;
  countryName: string;
  currency: string;
  currencyName: string;
  minorUnits: number;
  timezone: string;
  fiscalYearStartMonth: number;
  statutoryRegime: string;
  holidays: readonly HolidayDef[];
  leaveTypes: readonly LeaveTypeDef[];
  payComponents: readonly PayComponentDef[];
  statutoryForms: readonly CodeName[];
  locations: readonly LocationDef[];
};

const COMMON_DEPARTMENTS: readonly CodeName[] = [
  { code: "DEP-HR", name: "Human Resources" }, { code: "DEP-FIN", name: "Finance" }, { code: "DEP-OPS", name: "Operations" },
  { code: "DEP-ENG", name: "Engineering" }, { code: "DEP-SAL", name: "Sales" }, { code: "DEP-ADM", name: "Administration" },
];

const COMMON_GRADES: readonly GradeDef[] = [
  { code: "G1", name: "G1 Associate", level: 1 }, { code: "G2", name: "G2 Senior Associate", level: 2 },
  { code: "G3", name: "G3 Lead", level: 3 }, { code: "G4", name: "G4 Manager", level: 4 },
  { code: "G5", name: "G5 Senior Manager", level: 5 }, { code: "G6", name: "G6 Director", level: 6 },
];

/** Loss-of-pay deduction every company gets, so approved unpaid leave always has a payroll input target (workflow LOP consumer). */
export const LOP_PAY_COMPONENT: PayComponentDef = { code: "LOP", name: "Loss of Pay", kind: "deduction" };

export const COMMON_SHIFTS: readonly CodeName[] = [{ code: "SH-GEN", name: "General shift" }, { code: "SH-MOR", name: "Morning shift" }, { code: "SH-EVE", name: "Evening shift" }];
export const COMMON_DOCUMENT_TYPES: readonly CodeName[] = [
  { code: "DT-ID", name: "Government identity proof" }, { code: "DT-ADDR", name: "Address proof" }, { code: "DT-EDU", name: "Education certificate" },
  { code: "DT-EXP", name: "Experience letter" }, { code: "DT-OFFER", name: "Offer letter" }, { code: "DT-PHOTO", name: "Photograph" },
];
export const COMMON_WORKER_CATEGORIES: readonly CodeName[] = [{ code: "WC-STAFF", name: "Staff" }, { code: "WC-WORKER", name: "Worker" }, { code: "WC-CONTRACT", name: "Contract" }, { code: "WC-INTERN", name: "Intern" }];
export const INTEGRATION_CATALOG: readonly (CodeName & { category: string })[] = [
  { code: "INT-SAP", name: "SAP S/4HANA", category: "erp" }, { code: "INT-NETSUITE", name: "Oracle NetSuite", category: "erp" },
  { code: "INT-TALLY", name: "Tally Prime", category: "erp" }, { code: "INT-BIOMETRIC", name: "Biometric attendance devices", category: "attendance" },
  { code: "INT-BANK", name: "Bank salary disbursement file", category: "banking" }, { code: "INT-SSO", name: "SAML / OIDC single sign-on", category: "identity" },
  // PALBON Suites (MultipliersKraft): two-way sync of organisation, people and capability data.
  { code: "INT-PALBON", name: "PALBON Suites", category: "suite" },
];

export const COUNTRY_PACKS: Readonly<Record<string, CountryPack>> = {
  IN: {
    country: "IN", countryName: "India", currency: "INR", currencyName: "Indian Rupee", minorUnits: 2, timezone: "Asia/Kolkata",
    fiscalYearStartMonth: 4, statutoryRegime: "IN-STAT",
    holidays: [{ monthDay: "01-26", name: "Republic Day" }, { monthDay: "05-01", name: "Labour Day" }, { monthDay: "08-15", name: "Independence Day" }, { monthDay: "10-02", name: "Gandhi Jayanti" }, { monthDay: "12-25", name: "Christmas" }],
    leaveTypes: [
      { code: "EL", name: "Earned Leave", annualDays: 18, carryForward: 45, paid: true }, { code: "CL", name: "Casual Leave", annualDays: 8, carryForward: 0, paid: true },
      { code: "SL", name: "Sick Leave", annualDays: 8, carryForward: 0, paid: true }, { code: "ML", name: "Maternity Leave", annualDays: 182, carryForward: 0, paid: true },
      { code: "LOP", name: "Loss of Pay", annualDays: 0, carryForward: 0, paid: false },
    ],
    payComponents: [
      { code: "BASIC", name: "Basic", kind: "earning" }, { code: "HRA", name: "House Rent Allowance", kind: "earning" }, { code: "SPL", name: "Special Allowance", kind: "earning" },
      { code: "PF_EE", name: "Provident Fund (employee)", kind: "deduction" }, { code: "PT", name: "Professional Tax", kind: "deduction" }, { code: "TDS", name: "Income Tax (TDS)", kind: "deduction" },
      { code: "PF_ER", name: "Provident Fund (employer)", kind: "employer_contribution" }, { code: "ESI_ER", name: "ESI (employer)", kind: "employer_contribution" },
    ],
    statutoryForms: [{ code: "IN-FORM-28", name: "Form 28 muster roll" }, { code: "IN-ECR", name: "PF electronic challan cum return" }, { code: "IN-24Q", name: "TDS return 24Q" }, { code: "IN-GRAT-F", name: "Gratuity Form F" }],
    locations: [{ code: "LOC-HQ", name: "Head office", city: "Bengaluru", state: "Karnataka" }, { code: "LOC-MUM", name: "Mumbai office", city: "Mumbai", state: "Maharashtra" }],
  },
  AE: {
    country: "AE", countryName: "United Arab Emirates", currency: "AED", currencyName: "UAE Dirham", minorUnits: 2, timezone: "Asia/Dubai",
    fiscalYearStartMonth: 1, statutoryRegime: "AE-STAT",
    holidays: [{ monthDay: "01-01", name: "New Year's Day" }, { monthDay: "12-01", name: "Commemoration Day" }, { monthDay: "12-02", name: "National Day" }, { monthDay: "12-03", name: "National Day holiday" }],
    leaveTypes: [{ code: "AL", name: "Annual Leave", annualDays: 30, carryForward: 15, paid: true }, { code: "SL", name: "Sick Leave", annualDays: 15, carryForward: 0, paid: true }, { code: "ML", name: "Maternity Leave", annualDays: 60, carryForward: 0, paid: true }, { code: "UPL", name: "Unpaid Leave", annualDays: 0, carryForward: 0, paid: false }],
    payComponents: [{ code: "BASIC", name: "Basic", kind: "earning" }, { code: "HOUSING", name: "Housing Allowance", kind: "earning" }, { code: "TRANSPORT", name: "Transport Allowance", kind: "earning" }, { code: "GPSSA_EE", name: "Pension (employee)", kind: "deduction" }, { code: "GPSSA_ER", name: "Pension (employer)", kind: "employer_contribution" }],
    statutoryForms: [{ code: "AE-WPS-SIF", name: "WPS salary information file" }],
    locations: [{ code: "LOC-HQ", name: "Head office", city: "Dubai", state: "Dubai" }],
  },
  GB: {
    country: "GB", countryName: "United Kingdom", currency: "GBP", currencyName: "Pound Sterling", minorUnits: 2, timezone: "Europe/London",
    fiscalYearStartMonth: 4, statutoryRegime: "GB-STAT",
    holidays: [{ monthDay: "01-01", name: "New Year's Day" }, { monthDay: "12-25", name: "Christmas Day" }, { monthDay: "12-26", name: "Boxing Day" }],
    leaveTypes: [{ code: "AL", name: "Annual Leave", annualDays: 28, carryForward: 5, paid: true }, { code: "SSP", name: "Statutory Sick Pay", annualDays: 0, carryForward: 0, paid: true }, { code: "SMP", name: "Statutory Maternity Leave", annualDays: 273, carryForward: 0, paid: true }],
    payComponents: [{ code: "BASIC", name: "Basic salary", kind: "earning" }, { code: "PAYE", name: "PAYE income tax", kind: "deduction" }, { code: "NI_EE", name: "National Insurance (employee)", kind: "deduction" }, { code: "NI_ER", name: "National Insurance (employer)", kind: "employer_contribution" }, { code: "PENSION_ER", name: "Workplace pension (employer)", kind: "employer_contribution" }],
    statutoryForms: [{ code: "GB-FPS", name: "Full Payment Submission" }, { code: "GB-P60", name: "P60 end of year certificate" }],
    locations: [{ code: "LOC-HQ", name: "Head office", city: "London", state: "England" }],
  },
  SG: {
    country: "SG", countryName: "Singapore", currency: "SGD", currencyName: "Singapore Dollar", minorUnits: 2, timezone: "Asia/Singapore",
    fiscalYearStartMonth: 1, statutoryRegime: "SG-STAT",
    holidays: [{ monthDay: "01-01", name: "New Year's Day" }, { monthDay: "05-01", name: "Labour Day" }, { monthDay: "08-09", name: "National Day" }, { monthDay: "12-25", name: "Christmas Day" }],
    leaveTypes: [{ code: "AL", name: "Annual Leave", annualDays: 14, carryForward: 7, paid: true }, { code: "SL", name: "Sick Leave", annualDays: 14, carryForward: 0, paid: true }, { code: "CCL", name: "Childcare Leave", annualDays: 6, carryForward: 0, paid: true }],
    payComponents: [{ code: "BASIC", name: "Basic salary", kind: "earning" }, { code: "CPF_EE", name: "CPF (employee)", kind: "deduction" }, { code: "CPF_ER", name: "CPF (employer)", kind: "employer_contribution" }, { code: "SDL", name: "Skills Development Levy", kind: "employer_contribution" }],
    statutoryForms: [{ code: "SG-IR8A", name: "IR8A employment income" }, { code: "SG-CPF", name: "CPF contribution submission" }],
    locations: [{ code: "LOC-HQ", name: "Head office", city: "Singapore", state: "Singapore" }],
  },
};

export const SUPPORTED_MASTER_COUNTRIES = Object.keys(COUNTRY_PACKS) as readonly string[];

export function defaultDepartments(): CodeName[] { return COMMON_DEPARTMENTS.map((d) => ({ ...d })); }
export function defaultGrades(): GradeDef[] { return COMMON_GRADES.map((g) => ({ ...g })); }
