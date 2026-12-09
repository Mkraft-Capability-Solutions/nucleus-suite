/**
 * The three domain demo companies and their nine people, shared by steps 04, 05 and 06.
 * Names, addresses and identifiers are fictitious. No secrets live here.
 */
export type RoleCode = "owner" | "hr-admin" | "payroll-admin" | "recruiter" | "manager" | "finance-approver" | "auditor" | "employee";

export type Resource = {
  key: string; first: string; last: string; email: string; roles: RoleCode[];
  designation: string; department: string; grade: string; basicMinor: number;
  /** Lifecycle state the scenario data leaves this person in. */
  state: "active" | "notice" | "exited" | "onboarding";
  manager?: string; gender: "male" | "female"; dob: string; joinedYearsAgo: number;
};

export type Company = {
  key: "IT" | "MFG" | "SVC"; slug: string; name: string; legalName: string; domain: string; industry: string;
  city: string; state: string; pin: string; site: string; siteType: string; weekdays: number[];
  shifts: Array<{ code: string; name: string; start: string; end: string; breakMinutes: number }>;
  people: Resource[];
};

const nine = (domain: string, p: Omit<Resource, "email">[]): Resource[] =>
  p.map((r) => ({ ...r, email: `${r.first.toLowerCase()}.${r.last.toLowerCase()}@${domain}` }));

export const COMPANIES: Company[] = [
  {
    key: "IT", slug: "nexora-technologies", name: "Nexora Technologies", legalName: "Nexora Technologies Private Limited",
    domain: "nexora.demo", industry: "Information technology services", city: "Bengaluru", state: "Karnataka", pin: "560103",
    site: "Bengaluru – Outer Ring Road Campus", siteType: "Technology centre", weekdays: [1, 2, 3, 4, 5],
    shifts: [{ code: "GEN", name: "General 09:30–18:30", start: "09:30", end: "18:30", breakMinutes: 60 }, { code: "US", name: "US overlap 14:00–23:00", start: "14:00", end: "23:00", breakMinutes: 60 }],
    people: nine("nexora.demo", [
      { key: "hr", first: "Aditi", last: "Rao", roles: ["owner", "hr-admin"], designation: "Head of People", department: "Human Resources", grade: "G7", basicMinor: 9_500_000, state: "active", gender: "female", dob: "1985-03-14", joinedYearsAgo: 6 },
      { key: "payroll", first: "Kunal", last: "Bhatt", roles: ["payroll-admin"], designation: "Payroll Manager", department: "Finance", grade: "G6", basicMinor: 7_200_000, state: "active", manager: "finance", gender: "male", dob: "1988-07-02", joinedYearsAgo: 4 },
      { key: "recruiter", first: "Ishita", last: "Menon", roles: ["recruiter"], designation: "Talent Acquisition Lead", department: "Human Resources", grade: "G5", basicMinor: 5_800_000, state: "active", manager: "hr", gender: "female", dob: "1991-11-20", joinedYearsAgo: 3 },
      { key: "manager", first: "Rahul", last: "Deshpande", roles: ["manager"], designation: "Engineering Manager", department: "Engineering", grade: "G6", basicMinor: 8_400_000, state: "active", manager: "hr", gender: "male", dob: "1986-01-09", joinedYearsAgo: 5 },
      { key: "finance", first: "Sunita", last: "Agarwal", roles: ["finance-approver"], designation: "Finance Controller", department: "Finance", grade: "G7", basicMinor: 9_000_000, state: "active", manager: "hr", gender: "female", dob: "1982-05-27", joinedYearsAgo: 7 },
      { key: "auditor", first: "Vivek", last: "Saxena", roles: ["auditor"], designation: "Internal Auditor", department: "Risk & Compliance", grade: "G5", basicMinor: 6_100_000, state: "active", manager: "finance", gender: "male", dob: "1989-09-15", joinedYearsAgo: 2 },
      { key: "emp1", first: "Pranav", last: "Kulkarni", roles: ["employee"], designation: "Senior Software Engineer", department: "Engineering", grade: "G4", basicMinor: 6_500_000, state: "active", manager: "manager", gender: "male", dob: "1994-02-18", joinedYearsAgo: 3 },
      { key: "emp2", first: "Neha", last: "Fernandes", roles: ["employee"], designation: "QA Engineer", department: "Engineering", grade: "G3", basicMinor: 4_200_000, state: "notice", manager: "manager", gender: "female", dob: "1996-08-30", joinedYearsAgo: 2 },
      { key: "emp3", first: "Arnav", last: "Chopra", roles: ["employee"], designation: "Software Engineer", department: "Engineering", grade: "G3", basicMinor: 4_000_000, state: "exited", manager: "manager", gender: "male", dob: "1997-12-05", joinedYearsAgo: 2 },
    ]),
  },
  {
    key: "MFG", slug: "vardhan-precision", name: "Vardhan Precision Industries", legalName: "Vardhan Precision Industries Limited",
    domain: "vardhan.demo", industry: "Engineering & manufacturing", city: "Pune", state: "Maharashtra", pin: "410501",
    site: "Pune – Chakan Plant", siteType: "Factory", weekdays: [1, 2, 3, 4, 5, 6],
    shifts: [{ code: "A", name: "Shift A 06:00–14:00", start: "06:00", end: "14:00", breakMinutes: 30 }, { code: "B", name: "Shift B 14:00–22:00", start: "14:00", end: "22:00", breakMinutes: 30 }, { code: "C", name: "Shift C 22:00–06:00", start: "22:00", end: "06:00", breakMinutes: 30 }],
    people: nine("vardhan.demo", [
      { key: "hr", first: "Meenal", last: "Joshi", roles: ["owner", "hr-admin"], designation: "HR & Admin Head", department: "Human Resources", grade: "G7", basicMinor: 8_200_000, state: "active", gender: "female", dob: "1980-04-11", joinedYearsAgo: 9 },
      { key: "payroll", first: "Sachin", last: "Pawar", roles: ["payroll-admin"], designation: "Payroll & Statutory Officer", department: "Finance", grade: "G5", basicMinor: 5_400_000, state: "active", manager: "finance", gender: "male", dob: "1987-10-03", joinedYearsAgo: 6 },
      { key: "recruiter", first: "Komal", last: "Shinde", roles: ["recruiter"], designation: "Recruitment Executive", department: "Human Resources", grade: "G4", basicMinor: 3_600_000, state: "active", manager: "hr", gender: "female", dob: "1993-06-22", joinedYearsAgo: 3 },
      { key: "manager", first: "Dattatray", last: "Kale", roles: ["manager"], designation: "Production Manager", department: "Production", grade: "G6", basicMinor: 7_000_000, state: "active", manager: "hr", gender: "male", dob: "1979-12-17", joinedYearsAgo: 11 },
      { key: "finance", first: "Rajesh", last: "Bhosale", roles: ["finance-approver"], designation: "Plant Finance Manager", department: "Finance", grade: "G6", basicMinor: 7_400_000, state: "active", manager: "hr", gender: "male", dob: "1981-02-08", joinedYearsAgo: 8 },
      { key: "auditor", first: "Shraddha", last: "Gokhale", roles: ["auditor"], designation: "EHS & Compliance Auditor", department: "Safety & Compliance", grade: "G5", basicMinor: 5_000_000, state: "active", manager: "finance", gender: "female", dob: "1990-03-29", joinedYearsAgo: 4 },
      { key: "emp1", first: "Ganesh", last: "Jadhav", roles: ["employee"], designation: "CNC Machine Operator", department: "Production", grade: "G2", basicMinor: 2_100_000, state: "active", manager: "manager", gender: "male", dob: "1992-07-14", joinedYearsAgo: 5 },
      { key: "emp2", first: "Swapnil", last: "More", roles: ["employee"], designation: "Quality Inspector", department: "Quality", grade: "G3", basicMinor: 2_600_000, state: "notice", manager: "manager", gender: "male", dob: "1995-01-25", joinedYearsAgo: 3 },
      { key: "emp3", first: "Rupali", last: "Chavan", roles: ["employee"], designation: "Maintenance Technician", department: "Maintenance", grade: "G2", basicMinor: 2_300_000, state: "exited", manager: "manager", gender: "female", dob: "1994-09-09", joinedYearsAgo: 4 },
    ]),
  },
  {
    key: "SVC", slug: "sahyog-services", name: "Sahyog Facility Services", legalName: "Sahyog Facility Services Private Limited",
    domain: "sahyog.demo", industry: "Facility & field services", city: "Gurugram", state: "Haryana", pin: "122002",
    site: "Gurugram – Regional Office, Cyber City", siteType: "Regional office", weekdays: [1, 2, 3, 4, 5, 6],
    shifts: [{ code: "DAY", name: "Day 08:00–17:00", start: "08:00", end: "17:00", breakMinutes: 60 }, { code: "NIGHT", name: "Night 20:00–05:00", start: "20:00", end: "05:00", breakMinutes: 60 }],
    people: nine("sahyog.demo", [
      { key: "hr", first: "Harpreet", last: "Kaur", roles: ["owner", "hr-admin"], designation: "Head – HR Operations", department: "Human Resources", grade: "G7", basicMinor: 7_800_000, state: "active", gender: "female", dob: "1983-08-19", joinedYearsAgo: 7 },
      { key: "payroll", first: "Mohit", last: "Arora", roles: ["payroll-admin"], designation: "Payroll Lead", department: "Finance", grade: "G5", basicMinor: 5_200_000, state: "active", manager: "finance", gender: "male", dob: "1988-12-01", joinedYearsAgo: 5 },
      { key: "recruiter", first: "Tanvi", last: "Malhotra", roles: ["recruiter"], designation: "Field Hiring Specialist", department: "Human Resources", grade: "G4", basicMinor: 3_900_000, state: "active", manager: "hr", gender: "female", dob: "1994-04-07", joinedYearsAgo: 2 },
      { key: "manager", first: "Gurdeep", last: "Singh", roles: ["manager"], designation: "Client Site Operations Manager", department: "Operations", grade: "G6", basicMinor: 6_600_000, state: "active", manager: "hr", gender: "male", dob: "1984-06-13", joinedYearsAgo: 6 },
      { key: "finance", first: "Anjali", last: "Bansal", roles: ["finance-approver"], designation: "Finance & Billing Manager", department: "Finance", grade: "G6", basicMinor: 6_900_000, state: "active", manager: "hr", gender: "female", dob: "1985-10-24", joinedYearsAgo: 6 },
      { key: "auditor", first: "Nitin", last: "Yadav", roles: ["auditor"], designation: "Compliance Auditor", department: "Risk & Compliance", grade: "G5", basicMinor: 4_800_000, state: "active", manager: "finance", gender: "male", dob: "1990-02-16", joinedYearsAgo: 3 },
      { key: "emp1", first: "Ramesh", last: "Kumar", roles: ["employee"], designation: "Field Technician", department: "Operations", grade: "G2", basicMinor: 2_000_000, state: "active", manager: "manager", gender: "male", dob: "1993-05-30", joinedYearsAgo: 4 },
      { key: "emp2", first: "Pooja", last: "Rawat", roles: ["employee"], designation: "Client Site Supervisor", department: "Operations", grade: "G3", basicMinor: 2_800_000, state: "notice", manager: "manager", gender: "female", dob: "1995-11-11", joinedYearsAgo: 2 },
      { key: "emp3", first: "Sandeep", last: "Negi", roles: ["employee"], designation: "Housekeeping Supervisor", department: "Operations", grade: "G2", basicMinor: 2_200_000, state: "exited", manager: "manager", gender: "male", dob: "1991-03-03", joinedYearsAgo: 5 },
    ]),
  },
];

/** Custom roles added on top of the platform role templates (owner, hr-manager, manager, payroll-admin, employee). */
export const CUSTOM_ROLES: Array<{ code: RoleCode; name: string; include: string[]; exclude: string[] }> = [
  { code: "hr-admin", name: "HR Admin", include: ["employee.%", "hr.%", "document.%", "leave.%", "attendance.%", "talent.%", "recruitment.%", "workforce.%", "membership.read", "role.read", "policy.manage", "compliance.filing.read"], exclude: ["%.self.%"] },
  { code: "recruiter", name: "Recruiter", include: ["recruitment.%", "employee.read", "document.read", "document.write", "hr.letters.read", "hr.letters.write", "talent.mobility.read"], exclude: [] },
  { code: "finance-approver", name: "Finance Approver", include: ["payroll.read", "payroll.accounting.%", "payroll.settlement.read", "payroll.settlement.approve", "loan.director.approve", "workforce.travel.approve", "workforce.travel.read", "workforce.assets.approve", "workforce.assets.read", "employee.read", "audit.read"], exclude: [] },
  { code: "auditor", name: "Auditor", include: ["%.read", "audit.read"], exclude: ["%.self.read", "employee.bank.read", "employee.health.read"] },
];
