import type { DemoOptions } from "./options";

/** Department vocabulary per company domain; designations run from most to least senior. Demo data only. */
export type DomainDepartment = { name: string; weight: number; designations: readonly string[] };
export type DomainPack = { departments: readonly DomainDepartment[]; shift: string; payStructure: string };

const HR: DomainDepartment = { name: "Human Resources", weight: 4, designations: ["HR Manager", "HR Business Partner", "Talent Acquisition Specialist", "HR Executive", "HR Coordinator"] };
const FIN: DomainDepartment = { name: "Finance", weight: 5, designations: ["Finance Manager", "Senior Accountant", "Accountant", "Accounts Executive", "Accounts Assistant"] };

export const DOMAIN_PACKS: Readonly<Record<DemoOptions["companyDomain"], DomainPack>> = {
  it: { shift: "General", payStructure: "Technology staff", departments: [HR, FIN,
    { name: "Engineering", weight: 40, designations: ["Engineering Manager", "Principal Engineer", "Senior Software Engineer", "Software Engineer", "Associate Software Engineer"] },
    { name: "Quality Engineering", weight: 10, designations: ["QA Manager", "Senior QA Engineer", "QA Engineer", "Test Analyst", "Associate QA Engineer"] },
    { name: "Product Management", weight: 6, designations: ["Product Director", "Senior Product Manager", "Product Manager", "Business Analyst", "Product Analyst"] },
    { name: "Cloud Operations", weight: 10, designations: ["Head of Infrastructure", "Senior DevOps Engineer", "DevOps Engineer", "Site Reliability Engineer", "Systems Administrator"] },
    { name: "Sales & Marketing", weight: 8, designations: ["Sales Director", "Senior Account Manager", "Account Manager", "Marketing Executive", "Sales Coordinator"] },
    { name: "Risk & Compliance", weight: 3, designations: ["Compliance Manager", "Senior Risk Analyst", "Risk Analyst", "Compliance Officer", "Compliance Executive"] }] },
  manufacturing: { shift: "Three-shift", payStructure: "Plant staff", departments: [HR, FIN,
    { name: "Production", weight: 40, designations: ["Plant Head", "Production Manager", "Shift Supervisor", "Machine Operator", "Production Associate"] },
    { name: "Quality", weight: 12, designations: ["Quality Manager", "Senior Quality Engineer", "Quality Engineer", "Quality Inspector", "Quality Associate"] },
    { name: "Maintenance", weight: 12, designations: ["Maintenance Manager", "Senior Maintenance Engineer", "Maintenance Engineer", "Maintenance Technician", "Electrician"] },
    { name: "Stores & Logistics", weight: 8, designations: ["Supply Chain Manager", "Senior Planner", "Store Keeper", "Logistics Executive", "Material Handler"] },
    { name: "Safety & Compliance", weight: 4, designations: ["EHS Manager", "Senior Safety Officer", "Safety Officer", "Compliance Executive", "Safety Steward"] }] },
  hospitality: { shift: "Rotational", payStructure: "Hotel staff", departments: [HR, FIN,
    { name: "Front Office", weight: 15, designations: ["Front Office Manager", "Front Office Supervisor", "Guest Relations Executive", "Receptionist", "Bell Captain"] },
    { name: "Food & Beverage", weight: 30, designations: ["F&B Manager", "Restaurant Manager", "Captain", "Steward", "Commis"] },
    { name: "Housekeeping", weight: 25, designations: ["Executive Housekeeper", "Housekeeping Supervisor", "Room Attendant", "Laundry Attendant", "Public Area Attendant"] },
    { name: "Engineering", weight: 10, designations: ["Chief Engineer", "Duty Engineer", "Technician", "Electrician", "Plumber"] }] },
  services: { shift: "General", payStructure: "Services staff", departments: [HR, FIN,
    { name: "Operations", weight: 45, designations: ["Operations Head", "Operations Manager", "Team Lead", "Service Executive", "Service Associate"] },
    { name: "Client Services", weight: 20, designations: ["Client Services Director", "Account Manager", "Client Services Executive", "Support Executive", "Support Associate"] },
    { name: "Quality & Training", weight: 8, designations: ["Quality Manager", "Senior Trainer", "Trainer", "Quality Analyst", "Quality Associate"] },
    { name: "Risk & Compliance", weight: 4, designations: ["Compliance Manager", "Senior Risk Analyst", "Risk Analyst", "Compliance Officer", "Compliance Executive"] }] },
  retail: { shift: "Rotational", payStructure: "Store staff", departments: [HR, FIN,
    { name: "Store Operations", weight: 50, designations: ["Area Manager", "Store Manager", "Assistant Store Manager", "Sales Associate", "Cashier"] },
    { name: "Merchandising", weight: 12, designations: ["Merchandising Head", "Senior Merchandiser", "Merchandiser", "Visual Merchandiser", "Merchandising Assistant"] },
    { name: "Warehouse", weight: 15, designations: ["Warehouse Manager", "Inventory Controller", "Warehouse Supervisor", "Picker", "Loader"] }] },
  healthcare: { shift: "Rotational", payStructure: "Clinical staff", departments: [HR, FIN,
    { name: "Nursing", weight: 40, designations: ["Chief Nursing Officer", "Nursing Superintendent", "Charge Nurse", "Staff Nurse", "Nursing Assistant"] },
    { name: "Clinical Services", weight: 25, designations: ["Medical Director", "Consultant Physician", "Resident Doctor", "Medical Officer", "Clinical Assistant"] },
    { name: "Diagnostics", weight: 12, designations: ["Head of Diagnostics", "Senior Radiographer", "Lab Technologist", "Lab Technician", "Phlebotomist"] },
    { name: "Patient Services", weight: 10, designations: ["Patient Services Manager", "Patient Coordinator", "Front Desk Executive", "Billing Executive", "Patient Attendant"] }] },
  finance: { shift: "General", payStructure: "Financial services staff", departments: [HR, FIN,
    { name: "Retail Banking", weight: 35, designations: ["Branch Head", "Relationship Manager", "Senior Banking Officer", "Banking Officer", "Customer Service Officer"] },
    { name: "Credit & Risk", weight: 20, designations: ["Chief Risk Officer", "Credit Manager", "Senior Credit Analyst", "Credit Analyst", "Credit Officer"] },
    { name: "Operations", weight: 20, designations: ["Operations Head", "Operations Manager", "Senior Operations Officer", "Operations Officer", "Operations Associate"] },
    { name: "Risk & Compliance", weight: 6, designations: ["Compliance Manager", "Senior Risk Analyst", "Risk Analyst", "Compliance Officer", "Compliance Executive"] }] },
};

/** Seniority pyramid: share of a department at each designation level (most senior first). */
export const LEVEL_SHARE = [0.04, 0.1, 0.2, 0.36, 0.3] as const;
/** Monthly basic pay range per level in minor units of INR; other currencies convert through the FX rate. */
export const LEVEL_PAY_INR_MINOR: ReadonlyArray<readonly [number, number]> = [[22_000_000, 38_000_000], [11_000_000, 19_000_000], [7_000_000, 11_500_000], [4_000_000, 7_500_000], [1_800_000, 3_600_000]];

/** Allocates `total` slots across weights by largest remainder; deterministic and exact. */
export function allocate(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0) || 1;
  const raw = weights.map((w) => (w / sum) * total);
  const base = raw.map(Math.floor);
  let rest = total - base.reduce((s, n) => s + n, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) { if (rest <= 0) break; base[i]! += 1; rest -= 1; }
  return base;
}
