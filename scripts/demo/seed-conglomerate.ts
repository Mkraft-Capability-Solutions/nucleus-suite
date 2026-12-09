/**
 * Conglomerate seeder for the MKraft tenant: a group holding with child companies across industries and countries, and the
 * people scenarios that exercise them (inbound and outbound expatriates, a split-currency expatriate, an intra-group career
 * path, an expatriate document packet and visas that expire soon).
 *
 *   npx tsx scripts/demo/seed-conglomerate.ts            # dry run: one transaction, rolled back
 *   npx tsx scripts/demo/seed-conglomerate.ts --apply    # commit
 *
 * Sections, in one transaction:
 *   reference   countries + jurisdictions (AE, GB, SG) and currencies (AED, SGD, JPY) the group needs
 *   group       holding parent LE-00; LE-01 / LE-02 re-parented (LE-02 renamed); LE-03 … LE-07 children with vertical and currency
 *   org         establishments, a hospitality business unit, hospitality departments, Goa / Dubai / London / Singapore locations
 *   assign      every existing employee gets a company consistent with location and department; employments follow
 *   people      new employees (scenarios 2–5 and 7 plus staff so every company has people) with person, employment,
 *               position, assignment, career history and movement log rows
 *   documents   expatriate document packet (scenario 6)
 *   fx          exchange-rate snapshots to INR for USD, EUR, GBP, AED, SGD, JPY (and INR→SGD / INR→AED)
 *
 * Shapes stored where no column exists (documented here and in the report):
 *   employees.metadata.passportToken / passportExpiry / passportIssuingCountry / nationality / countryOfOrigin
 *   employees.metadata.isInternationalWorker (read by the employee flags service) and metadata.epfo
 *     = { internationalWorker, coveredBySSA, ssaCountry, certificateOfCoverage, validUntil }
 *   employees.metadata.frroRegistration = { number, office, registeredOn, validUntil }
 *   employees.metadata.assignment = { type: 'project' | 'deputation', homeEntityCode, hostEntityCode, startDate, plannedEndDate, ... }
 *   employees.metadata.paySplit = { basis: 'net_pay', fxPolicy, legs: [{ currency, percent, payingEntityCode, bankAccountRef }] }
 *   employees.metadata.allowances = [{ code, label, currency, amountMinor, frequency, paidOn? }]
 *   No payroll engine reads paySplit yet: payouts are not split by this data.
 *
 * Idempotent: every insert is guarded by NOT EXISTS on a stable key (entity code, metadata.seedKey, attributes.seedKey,
 * employee + movement type + effective date). Re-running adds nothing. Dates for the expiring-visa scenarios are fixed
 * relative to the day the employee is first created. All people, numbers and values are fictitious.
 * Reads MIGRATION_DATABASE_URL (and HRMS_FIELD_ENCRYPTION_KEY for visa numbers) from the environment only.
 */
import { createCipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const APPLY = process.argv.includes("--apply");
const TENANT_SLUG = "mkraft";
const SEED = "seed-conglomerate";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const DAY = 86_400_000;
const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
const iso = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY);
const fromToday = (days: number) => iso(addDays(today, days));
const json = (value: unknown) => JSON.stringify(value);

type Ctx = { client: PoolClient; tenantId: string; log: string[] };

async function rows<T>(ctx: Ctx, text: string, values: unknown[] = []): Promise<T[]> {
  return (await ctx.client.query(text, values)).rows as T[];
}
async function one<T>(ctx: Ctx, text: string, values: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(ctx, text, values))[0];
}
async function exec(ctx: Ctx, text: string, values: unknown[] = []): Promise<number> {
  return (await ctx.client.query(text, values)).rowCount ?? 0;
}

/** Same layout as src/server/workflows/field-encryption.ts encryptToBytes: 12-byte IV | 16-byte tag | ciphertext. */
function encryptToBytes(value: string, context: string): Buffer | null {
  const key = process.env.HRMS_FIELD_ENCRYPTION_KEY;
  if (!key || !/^[a-f\d]{64}$/i.test(key)) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(key, "hex"), iv);
  cipher.setAAD(Buffer.from(context));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
}

/** Same rule as src/lib/documents/access.ts classify. */
function classify(typeName: string): string {
  const name = typeName.toLowerCase();
  if (/aadhaar|pan card|passport|voter|driving|birth/.test(name)) return "identity";
  if (/visa|permit/.test(name)) return "immigration";
  if (/offer|appointment|relieving|experience|contract|letter/.test(name)) return "employment";
  if (/medical|fitness|health/.test(name)) return "medical";
  if (/degree|certificate|marksheet|education/.test(name)) return "education";
  if (/payslip|salary|form 16|tax/.test(name)) return "pay";
  return "other";
}

/* ------------------------------------------------------------------ */
/* Reference data                                                      */
/* ------------------------------------------------------------------ */

const COUNTRIES: Array<{ iso: string; name: string; currency: string; timezone: string }> = [
  { iso: "AE", name: "United Arab Emirates", currency: "AED", timezone: "Asia/Dubai" },
  { iso: "GB", name: "United Kingdom", currency: "GBP", timezone: "Europe/London" },
  { iso: "SG", name: "Singapore", currency: "SGD", timezone: "Asia/Singapore" },
];
const CURRENCIES: Array<{ code: string; numeric: string; name: string; symbol: string; minor: number }> = [
  { code: "AED", numeric: "784", name: "UAE Dirham", symbol: "AED", minor: 2 },
  { code: "SGD", numeric: "702", name: "Singapore Dollar", symbol: "S$", minor: 2 },
  { code: "JPY", numeric: "392", name: "Japanese Yen", symbol: "¥", minor: 0 },
];

type EntitySpec = {
  code: string; name: string; kind: "holding" | "subsidiary"; vertical: string; industry: string; currency: string;
  country: string; parent: string | null; city: string; role: string;
};
const ENTITIES: EntitySpec[] = [
  { code: "LE-00", name: "MKraft Group Holdings Pvt Ltd", kind: "holding", vertical: "CORPORATE", industry: "Corporate head office", currency: "INR", country: "IN", parent: null, city: "Bengaluru", role: "Group holding company and corporate head office" },
  { code: "LE-01", name: "Mkraft Textiles Pvt Ltd", kind: "subsidiary", vertical: "MANUFACTURING", industry: "Textile manufacturing", currency: "INR", country: "IN", parent: "LE-00", city: "Bengaluru", role: "Textile plants at Peenya and Chakan" },
  { code: "LE-02", name: "Mkraft Precision Manufacturing Pvt Ltd", kind: "subsidiary", vertical: "MANUFACTURING", industry: "Precision components manufacturing", currency: "INR", country: "IN", parent: "LE-00", city: "Chennai", role: "Component plants at Oragadam and Medchal" },
  { code: "LE-03", name: "Mkraft Corporate Services Pvt Ltd", kind: "subsidiary", vertical: "CORPORATE", industry: "Shared corporate services", currency: "INR", country: "IN", parent: "LE-00", city: "Bengaluru", role: "Finance, IT and engineering shared services" },
  { code: "LE-04", name: "Mkraft Hospitality Pvt Ltd", kind: "subsidiary", vertical: "HOSPITALITY", industry: "Hotels and resorts", currency: "INR", country: "IN", parent: "LE-00", city: "Goa", role: "Hotels and resorts in India" },
  { code: "LE-05", name: "Mkraft Hospitality LLC", kind: "subsidiary", vertical: "HOSPITALITY", industry: "Hotels and resorts", currency: "AED", country: "AE", parent: "LE-04", city: "Dubai", role: "Hotel operations in the UAE" },
  { code: "LE-06", name: "Mkraft Trading UK Ltd", kind: "subsidiary", vertical: "RETAIL", industry: "Textile trading and distribution", currency: "GBP", country: "GB", parent: "LE-00", city: "London", role: "European sales and distribution" },
  { code: "LE-07", name: "Mkraft Asia Pacific Pte Ltd", kind: "subsidiary", vertical: "CORPORATE", industry: "Regional headquarters", currency: "SGD", country: "SG", parent: "LE-00", city: "Singapore", role: "Asia Pacific regional headquarters" },
];

type LocationSpec = { code: string; name: string; city: string; state: string; pin: string; entity: string; country: string; type: string; payrollGroup: string };
const LOCATIONS: LocationSpec[] = [
  { code: "LOC-GOA", name: "Mkraft Bay Resort, Candolim", city: "Goa", state: "Goa", pin: "403515", entity: "LE-04", country: "IN", type: "Resort", payrollGroup: "HOSP-GOA" },
  { code: "LOC-DXB", name: "Mkraft Marina Hotel, Dubai", city: "Dubai", state: "Dubai", pin: "00000", entity: "LE-05", country: "AE", type: "Hotel", payrollGroup: "HOSP-DXB" },
  { code: "LOC-LON", name: "London Sales Office", city: "London", state: "England", pin: "EC2A 4NE", entity: "LE-06", country: "GB", type: "Office", payrollGroup: "UK" },
  { code: "LOC-SGP", name: "Singapore Regional Office", city: "Singapore", state: "Singapore", pin: "018989", entity: "LE-07", country: "SG", type: "Office", payrollGroup: "SG" },
];
const DEPARTMENTS: Array<{ code: string; name: string; type: string; level: string; parent: string; costCentre: string; location: string | null }> = [
  { code: "OU-200", name: "Hotel Operations", type: "Function", level: "2", parent: "OU-100", costCentre: "CC-8000", location: "LOC-GOA" },
  { code: "OU-210", name: "Front Office", type: "Sub-function", level: "3", parent: "OU-200", costCentre: "CC-8100", location: null },
  { code: "OU-220", name: "Food & Beverage", type: "Sub-function", level: "3", parent: "OU-200", costCentre: "CC-8200", location: null },
  { code: "OU-230", name: "Housekeeping", type: "Sub-function", level: "3", parent: "OU-200", costCentre: "CC-8300", location: null },
];

/** Existing employees: plant locations belong to the plant company; the Bengaluru office splits HO / shared services. */
function entityForExisting(department: string, location: string): string {
  if (location === "LOC-PLA" || location === "LOC-PUN") return "LE-01";
  if (location === "LOC-HYD" || location === "LOC-CHN") return "LE-02";
  if (["OU-130", "OU-150", "OU-170"].includes(department)) return "LE-03";
  return "LE-00";
}

/* ------------------------------------------------------------------ */
/* People scenarios                                                    */
/* ------------------------------------------------------------------ */

type Stage = {
  movement: "HIRE" | "INTER_COMPANY_TRANSFER" | "PROMOTION" | "CORPORATE_DEPUTATION";
  date: string; entity: string; designation: string; department: string; location: string; grade: string; manager: string | null; currency: string; remarks: string;
};
type Visa = {
  type: string; number: string; issuer: string; issued: string; expires: string; entry: "SINGLE" | "MULTIPLE";
  permitNumber: string | null; permitExpires: string | null;
};
type PersonSpec = {
  key: string; first: string; last: string; gender: "Male" | "Female"; dob: string; nationality: string;
  profile: string; category: "Staff"; basicMinor: number; baseCurrency: string;
  expat?: { home: string; host: string; taxResidency: string; sponsor: string; visa: Visa };
  extra?: Record<string, unknown>;
  /** Oldest first; the last stage is the current position. */
  stages: Stage[];
};

const CRITICAL_VISA_DAYS = 5;

const PEOPLE: PersonSpec[] = [
  // Hospitality India
  { key: "ananya-desai", first: "Ananya", last: "Desai", gender: "Female", dob: "1979-02-14", nationality: "Indian", profile: "DES-03", category: "Staff", basicMinor: 26_500_000, baseCurrency: "INR",
    stages: [{ movement: "HIRE", date: "2015-03-02", entity: "LE-04", designation: "General Manager – Resort Operations", department: "OU-200", location: "LOC-GOA", grade: "A", manager: "E1001", currency: "INR", remarks: "Appointed General Manager for the Candolim resort" }] },
  { key: "rohan-dsouza", first: "Rohan", last: "D'Souza", gender: "Male", dob: "1996-07-22", nationality: "Indian", profile: "DES-11", category: "Staff", basicMinor: 3_400_000, baseCurrency: "INR",
    stages: [{ movement: "HIRE", date: "2022-11-14", entity: "LE-04", designation: "Front Office Executive", department: "OU-210", location: "LOC-GOA", grade: "D", manager: "ananya-desai", currency: "INR", remarks: "Joined the front office team" }] },
  { key: "priya-fernandes", first: "Priya", last: "Fernandes", gender: "Female", dob: "1990-11-03", nationality: "Indian", profile: "DES-10", category: "Staff", basicMinor: 5_200_000, baseCurrency: "INR",
    stages: [{ movement: "HIRE", date: "2019-09-16", entity: "LE-04", designation: "Food & Beverage Supervisor", department: "OU-220", location: "LOC-GOA", grade: "C", manager: "ananya-desai", currency: "INR", remarks: "Joined food and beverage service" }] },

  // Scenario 3: outbound deputation, Indian corporate office → Dubai hospitality company
  { key: "rajiv-menon", first: "Rajiv", last: "Menon", gender: "Male", dob: "1982-05-09", nationality: "Indian", profile: "DES-05", category: "Staff", basicMinor: 2_800_000, baseCurrency: "INR",
    expat: { home: "IN", host: "AE", taxResidency: "AE", sponsor: "LE-05",
      visa: { type: "UAE employment residence visa", number: "201/2025/7/184420", issuer: "AE", issued: "2025-05-20", expires: "2027-05-19", entry: "MULTIPLE", permitNumber: "MOHRE-WP-58210374", permitExpires: "2027-05-19" } },
    extra: {
      passportToken: "Z4829173", passportExpiry: "2032-08-17", passportIssuingCountry: "IN",
      assignment: { type: "deputation", homeEntityCode: "LE-00", hostEntityCode: "LE-05", startDate: "2025-06-01", plannedEndDate: "2027-05-31", lienOnHomeEntity: true, familyStatus: "Accompanied" },
    },
    stages: [
      { movement: "HIRE", date: "2017-08-01", entity: "LE-00", designation: "Manager – Business Excellence", department: "OU-100", location: "LOC-BLR", grade: "C", manager: "E1001", currency: "INR", remarks: "Joined the corporate head office" },
      { movement: "PROMOTION", date: "2021-04-01", entity: "LE-00", designation: "Senior Manager – Business Excellence", department: "OU-100", location: "LOC-BLR", grade: "B", manager: "E1001", currency: "INR", remarks: "Promoted after the FY21 review cycle" },
      { movement: "CORPORATE_DEPUTATION", date: "2025-06-01", entity: "LE-05", designation: "Senior Manager – Hotel Operations", department: "OU-200", location: "LOC-DXB", grade: "B", manager: "ananya-desai", currency: "AED", remarks: "Deputed to the Dubai hotel for two years; lien retained with the head office" },
    ] },

  // Dubai staff, two with visas expiring soon (scenario 7)
  { key: "joseph-thomas", first: "Joseph", last: "Thomas", gender: "Male", dob: "1991-01-27", nationality: "Indian", profile: "DES-10", category: "Staff", basicMinor: 1_150_000, baseCurrency: "AED",
    expat: { home: "IN", host: "AE", taxResidency: "AE", sponsor: "LE-05",
      visa: { type: "UAE employment residence visa", number: "201/2024/7/093318", issuer: "AE", issued: iso(addDays(today, CRITICAL_VISA_DAYS - 730)), expires: fromToday(CRITICAL_VISA_DAYS), entry: "MULTIPLE", permitNumber: "MOHRE-WP-41772609", permitExpires: fromToday(CRITICAL_VISA_DAYS) } },
    extra: { passportToken: "W7315840", passportExpiry: "2030-03-11", passportIssuingCountry: "IN" },
    stages: [{ movement: "HIRE", date: "2022-02-07", entity: "LE-05", designation: "Front Office Supervisor", department: "OU-210", location: "LOC-DXB", grade: "C", manager: "rajiv-menon", currency: "AED", remarks: "Joined the Dubai hotel front office" }] },
  { key: "maria-santos", first: "Maria", last: "Santos", gender: "Female", dob: "1988-09-30", nationality: "Filipino", profile: "DES-10", category: "Staff", basicMinor: 980_000, baseCurrency: "AED",
    expat: { home: "PH", host: "AE", taxResidency: "AE", sponsor: "LE-05",
      visa: { type: "UAE employment residence visa", number: "201/2024/7/104552", issuer: "AE", issued: iso(addDays(today, 44 - 730)), expires: fromToday(44), entry: "MULTIPLE", permitNumber: "MOHRE-WP-41865213", permitExpires: fromToday(44) } },
    extra: { passportToken: "P8841207B", passportExpiry: "2029-06-04", passportIssuingCountry: "PH" },
    stages: [{ movement: "HIRE", date: "2021-10-04", entity: "LE-05", designation: "Housekeeping Supervisor", department: "OU-230", location: "LOC-DXB", grade: "C", manager: "rajiv-menon", currency: "AED", remarks: "Joined the Dubai hotel housekeeping team" }] },
  { key: "fatima-almansoori", first: "Fatima", last: "Al Mansoori", gender: "Female", dob: "1997-12-18", nationality: "Emirati", profile: "DES-11", category: "Staff", basicMinor: 1_350_000, baseCurrency: "AED",
    stages: [{ movement: "HIRE", date: "2024-03-11", entity: "LE-05", designation: "Guest Relations Executive", department: "OU-210", location: "LOC-DXB", grade: "D", manager: "rajiv-menon", currency: "AED", remarks: "Joined guest relations" }] },

  // Scenario 2: inbound expatriate at the India plant, two-year project
  { key: "lukas-hoffmann", first: "Lukas", last: "Hoffmann", gender: "Male", dob: "1986-04-19", nationality: "German", profile: "DES-08", category: "Staff", basicMinor: 24_000_000, baseCurrency: "EUR",
    expat: { home: "DE", host: "IN", taxResidency: "IN", sponsor: "LE-01",
      visa: { type: "Employment visa (E)", number: "VE4418273", issuer: "IN", issued: iso(addDays(today, 49 - 730)), expires: fromToday(49), entry: "MULTIPLE", permitNumber: null, permitExpires: null } },
    extra: {
      passportToken: "C7K4M2P9X", passportExpiry: "2031-05-18", passportIssuingCountry: "DE", countryOfOrigin: "DE", isInternationalWorker: true,
      frroRegistration: { number: "FRRO/BLR/2025/004871", office: "FRRO Bengaluru", registeredOn: iso(addDays(today, 49 - 730 + 12)), validUntil: fromToday(49) },
      epfo: { internationalWorker: true, coveredBySSA: true, ssaCountry: "DE", certificateOfCoverage: "DE-CoC-2025-118204", validUntil: fromToday(49) },
      assignment: { type: "project", homeEntityCode: null, hostEntityCode: "LE-01", project: "Robotic weaving line commissioning, Peenya Works", startDate: iso(addDays(today, 49 - 730 + 7)), plannedEndDate: fromToday(49) },
    },
    stages: [{ movement: "HIRE", date: iso(addDays(today, 49 - 730 + 7)), entity: "LE-01", designation: "Robotics Engineer – Automation", department: "OU-111", location: "LOC-PLA", grade: "B", manager: "E1016", currency: "INR", remarks: "Two-year project assignment for the robotic weaving line" }] },
  { key: "kenji-watanabe", first: "Kenji", last: "Watanabe", gender: "Male", dob: "1984-08-02", nationality: "Japanese", profile: "DES-08", category: "Staff", basicMinor: 19_500_000, baseCurrency: "JPY",
    expat: { home: "JP", host: "IN", taxResidency: "IN", sponsor: "LE-02",
      visa: { type: "Employment visa (E)", number: "VE5102968", issuer: "IN", issued: iso(addDays(today, 19 - 365)), expires: fromToday(19), entry: "MULTIPLE", permitNumber: null, permitExpires: null } },
    extra: {
      passportToken: "TR4472915", passportExpiry: "2029-11-22", passportIssuingCountry: "JP", countryOfOrigin: "JP", isInternationalWorker: true,
      frroRegistration: { number: "FRRO/CHN/2025/011536", office: "FRRO Chennai", registeredOn: iso(addDays(today, 19 - 365 + 10)), validUntil: fromToday(19) },
      epfo: { internationalWorker: true, coveredBySSA: true, ssaCountry: "JP", certificateOfCoverage: "JP-CoC-2025-660391", validUntil: fromToday(19) },
    },
    stages: [{ movement: "HIRE", date: iso(addDays(today, 19 - 365 + 5)), entity: "LE-02", designation: "Quality Systems Specialist", department: "OU-113", location: "LOC-CHN", grade: "B", manager: "E1054", currency: "INR", remarks: "One-year assignment to set up the quality management system" }] },

  // United Kingdom
  { key: "oliver-bennett", first: "Oliver", last: "Bennett", gender: "Male", dob: "1978-06-25", nationality: "British", profile: "DES-03", category: "Staff", basicMinor: 750_000, baseCurrency: "GBP",
    stages: [{ movement: "HIRE", date: "2018-01-08", entity: "LE-06", designation: "Head of Sales – Europe", department: "OU-140", location: "LOC-LON", grade: "A", manager: "E1001", currency: "GBP", remarks: "Joined to lead European sales" }] },
  { key: "hannah-clarke", first: "Hannah", last: "Clarke", gender: "Female", dob: "1992-03-12", nationality: "British", profile: "DES-06", category: "Staff", basicMinor: 420_000, baseCurrency: "GBP",
    stages: [{ movement: "HIRE", date: "2021-05-17", entity: "LE-06", designation: "Key Account Manager", department: "OU-140", location: "LOC-LON", grade: "C", manager: "oliver-bennett", currency: "GBP", remarks: "Joined key accounts" }] },

  // Scenario 4: split-currency expatriate in Singapore
  { key: "aditya-iyer", first: "Aditya", last: "Iyer", gender: "Male", dob: "1981-10-07", nationality: "Indian", profile: "DES-05", category: "Staff", basicMinor: 1_400_000, baseCurrency: "INR",
    expat: { home: "IN", host: "SG", taxResidency: "SG", sponsor: "LE-07",
      visa: { type: "Singapore Employment Pass", number: "G5518302K", issuer: "SG", issued: "2025-12-15", expires: "2028-12-14", entry: "MULTIPLE", permitNumber: "EP-G5518302K", permitExpires: "2028-12-14" } },
    extra: {
      passportToken: "V2093847", passportExpiry: "2033-02-02", passportIssuingCountry: "IN",
      assignment: { type: "deputation", homeEntityCode: "LE-00", hostEntityCode: "LE-07", startDate: "2024-01-15", plannedEndDate: "2028-12-31", lienOnHomeEntity: true, familyStatus: "Accompanied" },
      paySplit: {
        basis: "net_pay", fxPolicy: "Latest INR rate snapshot on the pay date", note: "Recorded for the split-pay process; the payroll calculation does not split payouts yet.",
        legs: [
          { currency: "SGD", percent: 70, payingEntityCode: "LE-07", bankAccountRef: "DBS Bank Singapore ****4821" },
          { currency: "INR", percent: 30, payingEntityCode: "LE-00", bankAccountRef: "HDFC Bank Bengaluru ****7730" },
        ],
      },
      allowances: [
        { code: "HOUSING", label: "Housing allowance", currency: "SGD", amountMinor: 450_000, frequency: "monthly" },
        { code: "RELOCATION", label: "Relocation allowance", currency: "SGD", amountMinor: 1_500_000, frequency: "one_time", paidOn: "2024-02-29" },
      ],
    },
    stages: [
      { movement: "HIRE", date: "2016-07-04", entity: "LE-00", designation: "Manager – Group Finance", department: "OU-150", location: "LOC-BLR", grade: "C", manager: "E1010", currency: "INR", remarks: "Joined group finance at the head office" },
      { movement: "CORPORATE_DEPUTATION", date: "2024-01-15", entity: "LE-07", designation: "Regional Finance Controller – Asia Pacific", department: "OU-150", location: "LOC-SGP", grade: "B", manager: "E1010", currency: "SGD", remarks: "Deputed to the Singapore regional headquarters; pay split 70% SGD / 30% INR" },
    ] },
  { key: "tan-weiling", first: "Wei Ling", last: "Tan", gender: "Female", dob: "1989-04-28", nationality: "Singaporean", profile: "DES-06", category: "Staff", basicMinor: 780_000, baseCurrency: "SGD",
    stages: [{ movement: "HIRE", date: "2023-08-01", entity: "LE-07", designation: "HR Business Partner – Asia Pacific", department: "OU-160", location: "LOC-SGP", grade: "C", manager: "aditya-iyer", currency: "SGD", remarks: "Joined regional HR" }] },

  // Scenario 5: career path across three companies, one record and one ID throughout
  { key: "pallavi-shetty", first: "Pallavi", last: "Shetty", gender: "Female", dob: "1993-01-16", nationality: "Indian", profile: "DES-05", category: "Staff", basicMinor: 14_500_000, baseCurrency: "INR",
    stages: [
      { movement: "HIRE", date: "2019-06-03", entity: "LE-04", designation: "Front Office Executive", department: "OU-210", location: "LOC-GOA", grade: "D", manager: "ananya-desai", currency: "INR", remarks: "Joined the Candolim resort front office" },
      { movement: "INTER_COMPANY_TRANSFER", date: "2022-07-01", entity: "LE-01", designation: "Plant Supervisor", department: "OU-112", location: "LOC-PLA", grade: "C", manager: "E1016", currency: "INR", remarks: "Transferred to Peenya Works after three years in hospitality" },
      { movement: "PROMOTION", date: "2024-04-01", entity: "LE-01", designation: "Staff Head – Assembly", department: "OU-112", location: "LOC-PLA", grade: "B", manager: "E1016", currency: "INR", remarks: "Promoted to head the assembly staff" },
      { movement: "INTER_COMPANY_TRANSFER", date: "2025-10-01", entity: "LE-00", designation: "Senior Manager – People Development", department: "OU-160", location: "LOC-BLR", grade: "B", manager: "E1004", currency: "INR", remarks: "Transferred to the corporate head office to lead people development" },
    ] },
];

const CAREER_TYPE: Record<Stage["movement"], string> = { HIRE: "joined", INTER_COMPANY_TRANSFER: "group_transfer", PROMOTION: "promotion", CORPORATE_DEPUTATION: "secondment" };

/** Exchange rates to INR (fictitious reference values for the demo). */
const FX: Array<[string, string, string]> = [
  ["USD", "INR", "88.4000"], ["EUR", "INR", "102.1500"], ["GBP", "INR", "116.3000"], ["AED", "INR", "24.0700"],
  ["SGD", "INR", "68.2000"], ["JPY", "INR", "0.5812"], ["INR", "SGD", "0.014663"], ["INR", "AED", "0.041545"],
];

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

async function reference(ctx: Ctx): Promise<string> {
  let countries = 0; let jurisdictions = 0; let currencies = 0;
  for (const country of COUNTRIES) {
    countries += await exec(ctx, `insert into countries (iso_code, name, default_currency_code, default_timezone, active)
      values ($1, $2, $3, $4, true) on conflict (iso_code) do nothing`, [country.iso, country.name, country.currency, country.timezone]);
    jurisdictions += await exec(ctx, `insert into jurisdictions (country_id, code, name, kind)
      select c.id, $1, $2, 'country' from countries c where c.iso_code = $1
        and not exists (select 1 from jurisdictions j where j.country_id = c.id and j.code = $1)`, [country.iso, country.name]);
  }
  for (const currency of CURRENCIES) {
    currencies += await exec(ctx, `insert into currencies (alpha_code, numeric_code, name, symbol, minor_units, active)
      values ($1, $2, $3, $4, $5, true) on conflict (alpha_code) do nothing`, [currency.code, currency.numeric, currency.name, currency.symbol, currency.minor]);
  }
  return `${countries} countries, ${jurisdictions} jurisdictions, ${currencies} currencies`;
}

async function jurisdictionOf(ctx: Ctx, iso2: string): Promise<string> {
  const row = await one<{ id: string }>(ctx, `select j.id from jurisdictions j join countries c on c.id = j.country_id
    where c.iso_code = $1 and j.kind = 'country' order by j.created_at limit 1`, [iso2]);
  if (!row) throw new Error(`No jurisdiction for ${iso2}`);
  return row.id;
}

async function entityIds(ctx: Ctx): Promise<Map<string, { id: string; name: string; currency: string }>> {
  const list = await rows<{ code: string; id: string; legal_name: string; currency_code: string }>(ctx,
    `select code, id, legal_name, currency_code from legal_entities where tenant_id = $1`, [ctx.tenantId]);
  return new Map(list.map((row) => [row.code, { id: row.id, name: row.legal_name, currency: row.currency_code }]));
}

async function group(ctx: Ctx): Promise<string> {
  let created = 0; let updated = 0;
  for (const spec of ENTITIES) {
    const jurisdiction = await jurisdictionOf(ctx, spec.country);
    const parentId = spec.parent ? (await entityIds(ctx)).get(spec.parent)?.id ?? null : null;
    if (spec.parent && !parentId) throw new Error(`Parent ${spec.parent} missing for ${spec.code}`);
    const attributes = { country: spec.country, city: spec.city, role: spec.role, seedSource: SEED };
    const exists = await one<{ id: string }>(ctx, `select id from legal_entities where tenant_id = $1 and code = $2`, [ctx.tenantId, spec.code]);
    if (!exists) {
      const id = randomUUID();
      created += await exec(ctx, `insert into legal_entities (id, tenant_id, jurisdiction_id, code, legal_name, currency_code, status, attributes,
          parent_legal_entity_id, entity_kind, industry, root_group_id, industry_vertical)
        values ($1, $2, $3, $4, $5, $6, 'active', $7::jsonb, $8, $9, $10, $1, $11)`,
        [id, ctx.tenantId, jurisdiction, spec.code, spec.name, spec.currency, json(attributes), parentId, spec.kind, spec.industry, spec.vertical]);
      continue;
    }
    updated += await exec(ctx, `update legal_entities set legal_name = $3, currency_code = $4, parent_legal_entity_id = $5, entity_kind = $6,
        industry = $7, industry_vertical = $8, jurisdiction_id = $9, attributes = attributes || $10::jsonb, updated_at = now()
      where tenant_id = $1 and id = $2 and (legal_name is distinct from $3 or currency_code is distinct from $4 or parent_legal_entity_id is distinct from $5
        or entity_kind is distinct from $6 or industry is distinct from $7 or industry_vertical is distinct from $8 or jurisdiction_id is distinct from $9
        or not attributes @> $10::jsonb)`,
      [ctx.tenantId, exists.id, spec.name, spec.currency, parentId, spec.kind, spec.industry, spec.vertical, jurisdiction, json(attributes)]);
  }
  return `${created} companies created, ${updated} updated`;
}

async function org(ctx: Ctx): Promise<string> {
  const entities = await entityIds(ctx);
  let establishments = 0; let units = 0; let departments = 0; let locations = 0;
  const establishmentFor = new Map<string, string>();
  for (const spec of LOCATIONS) {
    const entity = entities.get(spec.entity)!;
    const code = `EST-${spec.entity.slice(3)}`;
    let est = await one<{ id: string }>(ctx, `select id from establishments where tenant_id = $1 and attributes->>'code' = $2`, [ctx.tenantId, code]);
    if (!est) {
      est = await one<{ id: string }>(ctx, `insert into establishments (tenant_id, jurisdiction_id, legal_entity_id, attributes) values ($1, $2, $3, $4::jsonb) returning id`,
        [ctx.tenantId, await jurisdictionOf(ctx, spec.country), entity.id, json({ code, name: `${spec.city} establishment`, seedSource: SEED })]);
      establishments += 1;
    }
    establishmentFor.set(spec.code, est!.id);
  }
  let unit = await one<{ id: string }>(ctx, `select id from business_units where tenant_id = $1 and attributes->>'code' = 'BU-HOSP'`, [ctx.tenantId]);
  if (!unit) {
    unit = await one<{ id: string }>(ctx, `insert into business_units (tenant_id, legal_entity_id, attributes) values ($1, $2, $3::jsonb) returning id`,
      [ctx.tenantId, entities.get("LE-04")!.id, json({ code: "BU-HOSP", name: "Hospitality Business Unit", seedSource: SEED })]);
    units += 1;
  }
  for (const spec of DEPARTMENTS) {
    departments += await exec(ctx, `insert into departments (tenant_id, business_unit_id, attributes)
      select $1, $2, $3::jsonb where not exists (select 1 from departments where tenant_id = $1 and attributes->>'code' = $4)`,
      [ctx.tenantId, unit!.id, json({ Type: spec.type, code: spec.code, name: spec.name, Level: spec.level, Parent: spec.parent, "Cost centre": spec.costCentre,
        "Org unit code": spec.code, "Org unit name": spec.name, "Primary location": spec.location, seedSource: SEED }), spec.code]);
  }
  for (const spec of LOCATIONS) {
    locations += await exec(ctx, `insert into locations (tenant_id, establishment_id, attributes)
      select $1, $2, $3::jsonb where not exists (select 1 from locations where tenant_id = $1 and attributes->>'code' = $4)`,
      [ctx.tenantId, establishmentFor.get(spec.code), json({ PIN: spec.pin, City: spec.city, city: spec.city, code: spec.code, name: spec.name, State: spec.state, state: spec.state,
        Entity: spec.entity, country: spec.country, "Location code": spec.code, "Location name": spec.name, "Payroll group": spec.payrollGroup,
        "Establishment type": spec.type, "Factory Act applies": "N", "Factory licence": "Not applicable", seedSource: SEED }), spec.code]);
  }
  return `${establishments} establishments, ${units} business units, ${departments} departments, ${locations} locations`;
}

async function approver(ctx: Ctx): Promise<{ membershipId: string; userId: string; name: string }> {
  const row = await one<{ id: string; user_id: string; name: string }>(ctx, `select m.id, m.user_id, u.name from memberships m join "user" u on u.id = m.user_id
    where m.tenant_id = $1 and m.status = 'active' and m.role in ('hr-manager', 'hr-admin', 'owner') order by (m.role = 'hr-manager') desc, m.created_at limit 1`, [ctx.tenantId]);
  if (!row) throw new Error("No active HR approver membership");
  return { membershipId: row.id, userId: row.user_id, name: row.name };
}

async function assign(ctx: Ctx): Promise<string> {
  const entities = await entityIds(ctx);
  const hr = await approver(ctx);
  const pending = await rows<{ id: string; code: string; department: string; location: string }>(ctx,
    `select id, employee_code code, department, location from employees where tenant_id = $1 and legal_entity_id is null and not (metadata ? 'seedKey') order by employee_code`, [ctx.tenantId]);
  const counts = new Map<string, number>();
  for (const employee of pending) {
    const code = entityForExisting(employee.department, employee.location);
    const entity = entities.get(code)!;
    await exec(ctx, `update employees set legal_entity_id = $3,
        metadata = case when metadata ? 'Entity' then jsonb_set(metadata, '{Entity}', to_jsonb($4::text)) else metadata end, updated_at = now()
      where tenant_id = $1 and id = $2`, [ctx.tenantId, employee.id, entity.id, code]);
    await exec(ctx, `insert into employee_job_history (tenant_id, employee_id, movement_type, effective_from, legal_entity_id, legal_entity_name, location,
        department, designation, grade, category, manager_employee_id, manager_name, reason, source, recorded_by_membership_id, recorded_by_user_id)
      select e.tenant_id, e.id, 'updated', $3::date, $4, $5, e.location, e.department, e.designation,
        (select h.grade from employee_job_history h where h.tenant_id = e.tenant_id and h.employee_id = e.id order by h.effective_from desc, h.recorded_at desc limit 1),
        e.category, e.manager_employee_id,
        (select nullif(trim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, '')), '') from employees m where m.tenant_id = e.tenant_id and m.id = e.manager_employee_id),
        $6, 'backfill', $7, $8
      from employees e where e.tenant_id = $1 and e.id = $2`,
      [ctx.tenantId, employee.id, iso(today), entity.id, entity.name, `Placed in ${entity.name} when the group structure was set up`, hr.membershipId, hr.userId]);
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  // Employment rows follow the employee's company.
  const employments = await exec(ctx, `update employments em set legal_entity_id = e.legal_entity_id, updated_at = now()
    from employees e where em.tenant_id = $1 and e.tenant_id = em.tenant_id and e.id = em.employee_id
      and e.legal_entity_id is not null and em.legal_entity_id is distinct from e.legal_entity_id`, [ctx.tenantId]);
  const split = [...counts].map(([code, n]) => `${code}:${n}`).join(" ") || "none pending";
  return `${pending.length} employees placed (${split}); ${employments} employments re-pointed`;
}

type Refs = { departments: Map<string, string>; locations: Map<string, string>; grades: Map<string, string>; profiles: Map<string, string>; staff: string };
async function loadRefs(ctx: Ctx): Promise<Refs> {
  const map = async (table: string) => new Map((await rows<{ code: string; id: string }>(ctx,
    `select attributes->>'code' code, id from "${table}" where tenant_id = $1 and attributes ? 'code' order by created_at`, [ctx.tenantId])).map((row) => [row.code, row.id]));
  const staff = await one<{ id: string }>(ctx, `select id from worker_categories where tenant_id = $1 and attributes->>'name' = 'Staff' limit 1`, [ctx.tenantId]);
  if (!staff) throw new Error("Worker category Staff missing");
  return { departments: await map("departments"), locations: await map("locations"), grades: await map("grades"), profiles: await map("job_profiles"), staff: staff.id };
}

async function people(ctx: Ctx): Promise<string> {
  const entities = await entityIds(ctx);
  const refs = await loadRefs(ctx);
  const hr = await approver(ctx);
  const rootId = entities.get("LE-00")!.id;
  const idFor = new Map<string, string>();
  const resolveManager = async (ref: string | null): Promise<string | null> => {
    if (!ref) return null;
    if (idFor.has(ref)) return idFor.get(ref)!;
    const row = await one<{ id: string }>(ctx, `select id from employees where tenant_id = $1 and (employee_code = $2 or metadata->>'seedKey' = $2) limit 1`, [ctx.tenantId, ref]);
    if (!row) throw new Error(`Manager ${ref} not found`);
    return row.id;
  };
  let created = 0; let movements = 0; let history = 0; const createdCodes: string[] = [];
  for (const spec of PEOPLE) {
    const seedKey = `conglomerate:${spec.key}`;
    const current = spec.stages[spec.stages.length - 1]!;
    const first = spec.stages[0]!;
    const entity = entities.get(current.entity)!;
    const managerId = await resolveManager(current.manager);
    let employee = await one<{ id: string; code: string }>(ctx, `select id, employee_code code from employees where tenant_id = $1 and metadata->>'seedKey' = $2`, [ctx.tenantId, seedKey]);
    if (!employee) {
      const next = await one<{ code: string }>(ctx, `select 'E' || lpad((coalesce(max(substring(employee_code from '^E(\\d+)$')::int), 1000) + 1)::text, 4, '0') code from employees where tenant_id = $1`, [ctx.tenantId]);
      const person = await one<{ id: string }>(ctx, `insert into people (tenant_id, attributes) values ($1, $2::jsonb) returning id`,
        [ctx.tenantId, json({ fullName: `${spec.first} ${spec.last}`, seedSource: SEED })]);
      const id = randomUUID();
      const metadata = {
        seedKey, seedSource: SEED, fullName: `${spec.first} ${spec.last}`, firstName: spec.first, lastName: spec.last, gender: spec.gender, nationality: spec.nationality,
        Entity: current.entity, "Org unit": current.department, Location: current.location, Band: current.grade, dateOfBirth: spec.dob,
        ...(spec.extra ?? {}),
      };
      const visa = spec.expat?.visa;
      const cipher = visa ? encryptToBytes(visa.number, `employee-visa:${ctx.tenantId}:${id}`) : null;
      const payrollCurrency = current.currency;
      const designationLevel = ({ A: 1, B: 2, C: 3, D: 4, E: 5 } as Record<string, number>)[current.grade] ?? 0;
      await exec(ctx, `insert into employees (id, tenant_id, person_id, employee_code, first_name, last_name, work_email, designation, designation_level, department, location,
          category, manager_employee_id, joining_date, status, basic_salary_minor, currency, metadata, legal_entity_id, base_currency, payroll_currency,
          is_expatriate, home_country, host_country, tax_residency_country, sponsor_entity_id, visa_type, visa_number_ciphertext, visa_number_last4,
          visa_issuing_country, visa_issue_date, visa_expiry_date, visa_entry_type, work_permit_number, work_permit_expiry_date, date_of_birth, probation_end_date)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'regular', $12, $13::date, 'active', $14, $15, $16::jsonb, $17, $18, $19,
          $20, $21, $22, $23, $24, $25, $26, $27, $28, $29::date, $30::date, $31, $32, $33::date, $34::date, ($13::date + 180))`,
        [id, ctx.tenantId, person!.id, next!.code, spec.first, spec.last, `${spec.first}.${spec.last}`.toLowerCase().replace(/[^a-z.]/g, "") + "@demo.invalid",
          current.designation, designationLevel, current.department, current.location, managerId, first.date, spec.basicMinor, payrollCurrency, json(metadata), entity.id,
          spec.baseCurrency, payrollCurrency, Boolean(spec.expat), spec.expat?.home ?? null, spec.expat?.host ?? null, spec.expat?.taxResidency ?? null,
          spec.expat ? entities.get(spec.expat.sponsor)!.id : null, visa?.type ?? null, cipher, cipher ? visa!.number.slice(-4) : null,
          visa?.issuer ?? null, visa?.issued ?? null, visa?.expires ?? null, visa?.entry ?? null, visa?.permitNumber ?? null, visa?.permitExpires ?? null, spec.dob]);
      employee = { id, code: next!.code };
      created += 1; createdCodes.push(`${next!.code} ${spec.first} ${spec.last}`);

      const employment = await one<{ id: string }>(ctx, `insert into employments (tenant_id, employee_id, legal_entity_id, worker_category_id, attributes)
        values ($1, $2, $3, $4, $5::jsonb) returning id`, [ctx.tenantId, id, entity.id, refs.staff,
        json({ start_date: first.date, employment_type: "permanent", employeeCode: next!.code, employeeName: `${spec.first} ${spec.last}`, seedSource: SEED })]);
      const departmentId = refs.departments.get(current.department); const locationId = refs.locations.get(current.location);
      const gradeId = refs.grades.get(current.grade); const profileId = refs.profiles.get(spec.profile);
      if (!departmentId || !locationId || !gradeId || !profileId) throw new Error(`Reference data missing for ${spec.key}`);
      const positionCode = `POS-${next!.code}`;
      const position = await one<{ id: string }>(ctx, `insert into positions (tenant_id, department_id, grade_id, job_profile_id, location_id, record_status, attributes)
        values ($1, $2, $3, $4, $5, 'filled', $6::jsonb) returning id`, [ctx.tenantId, departmentId, gradeId, profileId, locationId,
        json({ code: positionCode, name: current.designation, title: current.designation, Status: "Filled", Grade: current.grade, Location: current.location,
          "Org unit": current.department, "Position code": positionCode, "Current incumbent": next!.code, fte: 1, seedSource: SEED })]);
      await exec(ctx, `insert into employee_assignments (tenant_id, employment_id, department_id, grade_id, location_id, position_id, manager_employee_id, attributes)
        values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`, [ctx.tenantId, employment!.id, departmentId, gradeId, locationId, position!.id, managerId,
        json({ effectiveFrom: current.date, reason: current.movement === "HIRE" ? "hire" : current.movement.toLowerCase(), seedSource: SEED })]);
    }
    idFor.set(spec.key, employee.id);

    // Career history + movement log, one row per stage (guarded per employee, type and date).
    let previous: Stage | null = null;
    for (const stage of spec.stages) {
      const to = entities.get(stage.entity)!;
      const from = previous ? entities.get(previous.entity)! : null;
      const stageManager = await resolveManager(stage.manager);
      // Approved two weeks before the effective date, recorded at 11:00 IST.
      const approvedAt = `${iso(addDays(new Date(`${stage.date}T00:00:00Z`), -14))}T05:30:00Z`;
      movements += await exec(ctx, `insert into employment_movement_logs (tenant_id, root_group_id, employee_id, movement_type, from_company_id, to_company_id,
          from_designation, to_designation, from_department, to_department, from_currency, to_currency, effective_date, remarks, approved_by, created_by, created_by_user_id, created_at)
        select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $14, $15, $15, $16, $17::timestamptz
        where not exists (select 1 from employment_movement_logs where tenant_id = $1 and employee_id = $3 and movement_type = $4 and effective_date = $13::date)`,
        [ctx.tenantId, rootId, employee.id, stage.movement, from?.id ?? null, to.id, previous?.designation ?? null, stage.designation,
          previous?.department ?? null, stage.department, previous?.currency ?? null, stage.currency, stage.date, stage.remarks, hr.membershipId, hr.userId, approvedAt]);
      history += await exec(ctx, `insert into employee_job_history (tenant_id, employee_id, movement_type, effective_from, legal_entity_id, legal_entity_name, location,
          department, designation, grade, category, manager_employee_id, manager_name, reason, source, recorded_by_membership_id, recorded_by_user_id, recorded_at)
        select $1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, 'regular', $11,
          (select nullif(trim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, '')), '') from employees m where m.tenant_id = $1 and m.id = $11),
          $12, $13, $14, $15, $16::timestamptz
        where not exists (select 1 from employee_job_history where tenant_id = $1 and employee_id = $2 and movement_type = $3 and effective_from = $4::date)`,
        [ctx.tenantId, employee.id, CAREER_TYPE[stage.movement], stage.date, to.id, to.name, stage.location, stage.department, stage.designation, stage.grade,
          stageManager, stage.remarks, stage.movement === "HIRE" ? "record_created" : "move", hr.membershipId, hr.userId, approvedAt]);
      previous = stage;
    }
  }
  return `${created} employees created${createdCodes.length ? ` (${createdCodes.join(", ")})` : ""}; ${movements} movement rows; ${history} history rows`;
}

const NEW_DOCUMENT_TYPES: Array<[string, string]> = [["DT-007", "Transfer letter"], ["DT-008", "Visa"], ["DT-009", "Tax residency certificate"]];

function transferLetter(args: { code: string; name: string; fromEntity: string; toEntity: string; designation: string; start: string; end: string; signatory: string }): string {
  return [
    args.fromEntity,
    "Corporate Head Office, Bengaluru",
    "",
    `Reference: MKG/HR/DEP/2025/0417`,
    `Date: 2025-05-12`,
    "",
    `To: ${args.name} (Employee ID ${args.code})`,
    "",
    "Subject: Deputation within the MKraft group",
    "",
    `Following the approval of the group HR committee, you are deputed to ${args.toEntity}, Dubai, United Arab Emirates,`,
    `as ${args.designation}, with effect from ${args.start} until ${args.end}, unless extended in writing.`,
    "",
    "1. Your employee ID, continuity of service and lien remain with the corporate head office throughout the deputation.",
    `2. During the deputation you will be paid in UAE Dirham (AED) by ${args.toEntity}, which sponsors your UAE residence visa and work permit.`,
    "3. Your home-country social security and retirement benefits continue as per group policy.",
    "4. Housing, annual home leave and medical cover are provided as per the group international assignment policy.",
    "5. On completion you will be repatriated to the corporate head office in a role of equivalent grade.",
    "",
    "Please sign and return a copy of this letter as acceptance.",
    "",
    `For ${args.fromEntity}`,
    args.signatory,
    "Human Resources",
    "",
  ].join("\n");
}

async function documents(ctx: Ctx): Promise<string> {
  const hr = await approver(ctx);
  const entities = await entityIds(ctx);
  let types = 0;
  for (const [code, name] of NEW_DOCUMENT_TYPES) {
    types += await exec(ctx, `insert into document_types (tenant_id, attributes) select $1, $2::jsonb
      where not exists (select 1 from document_types where tenant_id = $1 and attributes->>'code' = $3)`,
      [ctx.tenantId, json({ code, name, title: name, status: "active", description: name, seedSource: SEED }), code]);
  }
  const typeId = new Map((await rows<{ code: string; name: string; id: string }>(ctx,
    `select attributes->>'code' code, attributes->>'name' "name", id from document_types where tenant_id = $1`, [ctx.tenantId])).map((row) => [row.name, row.id]));
  const employee = async (key: string) => one<{ id: string; code: string; name: string }>(ctx,
    `select id, employee_code code, first_name || ' ' || last_name "name" from employees where tenant_id = $1 and metadata->>'seedKey' = $2`, [ctx.tenantId, `conglomerate:${key}`]);
  const rajiv = await employee("rajiv-menon");
  const lukas = await employee("lukas-hoffmann");
  const lukasVisa = PEOPLE.find((spec) => spec.key === "lukas-hoffmann")!.expat!.visa;
  const rajivVisa = PEOPLE.find((spec) => spec.key === "rajiv-menon")!.expat!.visa;
  if (!rajiv || !lukas) return `${types} document types; employees not created yet`;

  type DocSpec = { seedKey: string; employeeId: string; type: string; title: string; number: string | null; issued: string; expires: string | null; file?: { name: string; text: string } };
  const letter = transferLetter({ code: rajiv.code, name: rajiv.name, fromEntity: entities.get("LE-00")!.name, toEntity: entities.get("LE-05")!.name,
    designation: "Senior Manager – Hotel Operations", start: "2025-06-01", end: "2027-05-31", signatory: hr.name });
  const specs: DocSpec[] = [
    { seedKey: "doc:rajiv:transfer", employeeId: rajiv.id, type: "Transfer letter", title: "Deputation letter – Dubai hotel", number: "MKG/HR/DEP/2025/0417", issued: "2025-05-12", expires: null,
      file: { name: `deputation-letter-${rajiv.code}.txt`, text: letter } },
    { seedKey: "doc:rajiv:passport", employeeId: rajiv.id, type: "Passport", title: "Passport copy", number: "Z4829173", issued: "2022-08-18", expires: "2032-08-17" },
    { seedKey: "doc:rajiv:visa", employeeId: rajiv.id, type: "Visa", title: "UAE employment residence visa", number: rajivVisa.number, issued: rajivVisa.issued, expires: rajivVisa.expires },
    { seedKey: "doc:rajiv:trc", employeeId: rajiv.id, type: "Tax residency certificate", title: "UAE tax residency certificate 2026", number: "TRC-AE-2026-0083315", issued: "2026-02-10", expires: "2027-02-09" },
    { seedKey: "doc:lukas:passport", employeeId: lukas.id, type: "Passport", title: "Passport copy", number: "C7K4M2P9X", issued: "2021-05-19", expires: "2031-05-18" },
    { seedKey: "doc:lukas:visa", employeeId: lukas.id, type: "Visa", title: "Indian employment visa", number: lukasVisa.number, issued: lukasVisa.issued, expires: lukasVisa.expires },
  ];
  let created = 0; let files = 0;
  for (const spec of specs) {
    const exists = await one<{ id: string }>(ctx, `select id from documents where tenant_id = $1 and attributes->>'seedKey' = $2`, [ctx.tenantId, spec.seedKey]);
    if (exists) continue;
    const id = randomUUID();
    const classification = spec.type === "Tax residency certificate" ? "pay" : classify(spec.type);
    await exec(ctx, `insert into documents (id, tenant_id, document_type_id, employee_id, attributes) values ($1, $2, $3, $4, $5::jsonb)`,
      [id, ctx.tenantId, typeId.get(spec.type), spec.employeeId, json({ seedKey: spec.seedKey, seedSource: SEED, title: spec.title, code: spec.number, classification,
        issued_on: spec.issued, expires_at: spec.expires, verification: "verified", source: "hr", uploaded_by_user: hr.userId, uploaded_by_name: hr.name, current_version: spec.file ? 1 : 0 })]);
    created += 1;
    if (spec.file) {
      const bytes = Buffer.from(spec.file.text, "utf8");
      await exec(ctx, `insert into document_versions (tenant_id, document_id, attributes) values ($1, $2, $3::jsonb)`, [ctx.tenantId, id, json({
        version: 1, title: spec.title, file_name: spec.file.name, mime: "text/plain", size_bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
        scan: "available", scan_method: "file-signature", content_base64: bytes.toString("base64"), expires_at: spec.expires })]);
      files += 1;
    }
  }
  return `${types} document types, ${created} documents, ${files} with file content`;
}

async function fx(ctx: Ctx): Promise<string> {
  let created = 0;
  for (const [base, quote, rate] of FX) {
    const seedKey = `fx:${base}-${quote}:${iso(today).slice(0, 7)}`;
    created += await exec(ctx, `insert into exchange_rate_snapshots (tenant_id, base_currency_id, quote_currency_id, attributes)
      select $1, b.id, q.id, $2::jsonb from currencies b, currencies q
      where b.alpha_code = $3 and q.alpha_code = $4
        and not exists (select 1 from exchange_rate_snapshots e where e.tenant_id = $1 and e.attributes->>'seedKey' = $5)`,
      [ctx.tenantId, json({ rate, source: "Group treasury reference rate (demo)", effective_at: `${iso(today)}T00:00:00.000Z`, code: `FX-${base}-${quote}`, seedKey, seedSource: SEED }), base, quote, seedKey]);
  }
  return `${created} rate snapshots`;
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  const client = await pool.connect();
  try {
    await client.query("begin");
    const tenant = (await client.query(`select id from tenants where slug = $1`, [TENANT_SLUG])).rows[0] as { id: string } | undefined;
    if (!tenant) throw new Error(`Tenant ${TENANT_SLUG} not found`);
    // History rows are written explicitly with real effective dates; the capture trigger would stamp today's date instead.
    await client.query(`select set_config('app.job_history_recorded', 'on', true)`);
    const ctx: Ctx = { client, tenantId: tenant.id, log: [] };
    if (!encryptToBytes("probe", "probe")) console.info("note: HRMS_FIELD_ENCRYPTION_KEY not set — visa numbers are left empty (only type, issuer and dates are stored).");
    for (const [name, section] of [["reference", reference], ["group", group], ["org", org], ["assign", assign], ["people", people], ["documents", documents], ["fx", fx]] as const) {
      console.info(`${name.padEnd(10)} ${await section(ctx)}`);
    }
    await client.query(APPLY ? "commit" : "rollback");
    console.info(APPLY ? "Committed." : "Dry run — rolled back. Pass --apply to commit.");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
