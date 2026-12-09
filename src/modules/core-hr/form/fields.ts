import type { FieldRule } from "@/hooks/useFormValidation";
import { getPicklistOptions } from "@/lib/picklist-catalog";

/**
 * The employee form (text lives in the "modules.CoreHr.Form" locale namespace under `field_<key>`, `hint_<key>`,
 * `ph_<key>`, `section_<id>_title|desc`, `repeater_<key>`): the same fields and the same validation rules as the classic wizard
 * (EmployeeCreationWizard: TAB_RULES, field keys), grouped into sections. Keys are kept identical
 * so the stored record reads the same in both interfaces.
 */

export type FieldType = "text" | "email" | "tel" | "date" | "select" | "checkbox" | "textarea" | "number" | "manager" | "money";

export type FormField = {
  key: string;
  type?: FieldType;
  required?: boolean;
  options?: string[];
  /** True when the form shows a placeholder (`ph_<key>`) or a hint (`hint_<key>`) in the Form locale namespace. */
  placeholder?: true;
  hint?: true;
  /** The options are fixed codes whose text is `opt_<key>_<option>` in the Form locale namespace. */
  localized?: true;
  /** Full-width in the two-column grid. */
  wide?: boolean;
  autoComplete?: string;
  inputMode?: "numeric" | "tel" | "email" | "text";
  /** Only shown when this returns true for the current values. */
  showIf?: (values: Record<string, unknown>) => boolean;
  /** Read-only when editing an existing record. */
  lockedOnEdit?: boolean;
  /** For "money": the field holding the amount's currency (shown as one control with the amount). */
  currencyKey?: string;
};

export type Repeater = {
  key: "education" | "experience" | "dependants" | "nominees";
  fields: FormField[];
  empty: Record<string, unknown>;
};

export type FormSection = { id: string; fields: FormField[]; repeaters?: Repeater[] };

const pick = (code: string) => (getPicklistOptions(code) as Array<{ value: string }>).map((option) => option.value);

export const FORM_SECTIONS: FormSection[] = [
  {
    id: "identity",
    fields: [
      { key: "employeeCode", hint: true, required: true, lockedOnEdit: true },
      { key: "salutation", type: "select", options: pick("PL_SALUTATION") },
      { key: "firstName", required: true, autoComplete: "given-name" },
      { key: "middleName", autoComplete: "additional-name" },
      { key: "lastName", required: true, autoComplete: "family-name" },
      { key: "nameAsPerBank" },
      { key: "formerName", hint: true },
      { key: "gender", type: "select", required: true, options: pick("PL_GENDER") },
      { key: "dateOfBirth", type: "date", required: true },
      { key: "bloodGroup", type: "select", options: pick("PL_BLOOD_GROUP") },
      { key: "nationality" },
      { key: "placeOfBirth" },
      { key: "motherTongue" },
      { key: "socialCategory", type: "select", options: pick("PL_SOCIAL_CAT") },
      { key: "religion" },
      { key: "isDifferentlyAbled", type: "checkbox" },
      { key: "disabilityType", showIf: (values) => values.isDifferentlyAbled === true },
      { key: "disabilityPercent", hint: true, type: "number", showIf: (values) => values.isDifferentlyAbled === true },
      { key: "isExServiceman", type: "checkbox" },
    ],
  },
  {
    id: "family",
    fields: [
      { key: "maritalStatus", type: "select", options: pick("PL_MARITAL_STATUS") },
      { key: "marriageDate", type: "date", showIf: (values) => String(values.maritalStatus ?? "").toLowerCase() === "married" },
      { key: "fatherName" },
      { key: "motherName" },
      { key: "spouseName", showIf: (values) => String(values.maritalStatus ?? "").toLowerCase() === "married" },
    ],
    repeaters: [
      {
        key: "dependants",
        empty: { name: "", relation: "", dob: "", gender: "", insured: true },
        fields: [
          { key: "name" },
          { key: "relation", type: "select", options: pick("PL_RELATION") },
          { key: "dob", type: "date" },
          { key: "gender", type: "select", options: pick("PL_GENDER") },
          { key: "insured", type: "checkbox" },
        ],
      },
      {
        key: "nominees",
        empty: { name: "", relation: "", dob: "", sharePercent: 100, scheme: "PF", guardianName: "", address: "" },
        fields: [
          { key: "name" },
          { key: "relation", type: "select", options: pick("PL_RELATION") },
          { key: "dob", type: "date" },
          { key: "sharePercent", type: "number" },
          { key: "scheme", type: "select", localized: true, options: ["PF", "Gratuity", "ESI", "Insurance"] },
          { key: "guardianName" },
          { key: "address", wide: true },
        ],
      },
    ],
  },
  {
    id: "contact",
    fields: [
      { key: "mobile", placeholder: true, type: "tel", required: true, inputMode: "tel", autoComplete: "tel" },
      { key: "altMobile", type: "tel", inputMode: "tel" },
      { key: "personalEmail", type: "email", required: true, autoComplete: "email" },
      { key: "officialEmail", hint: true, type: "email" },
      { key: "presentAddr1", required: true, wide: true, autoComplete: "address-line1" },
      { key: "presentAddr2", wide: true, autoComplete: "address-line2" },
      { key: "presentCity", required: true, autoComplete: "address-level2" },
      { key: "presentDistrict" },
      { key: "presentState", required: true, autoComplete: "address-level1" },
      { key: "presentPin", required: true, inputMode: "numeric", autoComplete: "postal-code" },
      { key: "presentCountry", autoComplete: "country-name" },
      { key: "permanentSameAsPresent", type: "checkbox" },
      { key: "permanentAddress", type: "textarea", wide: true, showIf: (values) => values.permanentSameAsPresent === false },
      { key: "emergencyName", required: true },
      { key: "emergencyRelation", type: "select", options: pick("PL_RELATION") },
      { key: "emergencyPhone", type: "tel", required: true, inputMode: "tel" },
      { key: "emergencySecondaryName" },
      { key: "emergencySecondaryRelation", type: "select", options: pick("PL_RELATION") },
      { key: "emergencySecondaryPhone", type: "tel", inputMode: "tel" },
    ],
  },
  {
    id: "statutory",
    fields: [
      { key: "panToken", placeholder: true },
      { key: "aadhaarToken", placeholder: true, inputMode: "numeric" },
      { key: "uan", placeholder: true, inputMode: "numeric" },
      { key: "esiIp", placeholder: true, inputMode: "numeric" },
      { key: "passportToken" },
      { key: "passportExpiry", type: "date" },
      { key: "drivingLicence" },
      { key: "voterId" },
      { key: "npsPran" },
      { key: "isInternationalWorker", type: "checkbox" },
      { key: "countryOfOrigin", showIf: (values) => values.isInternationalWorker === true },
      { key: "workPermitNo", showIf: (values) => values.isInternationalWorker === true },
      { key: "workPermitExpiry", hint: true, type: "date", showIf: (values) => values.isInternationalWorker === true },
      { key: "bankName", required: true },
      { key: "bankBranch" },
      { key: "accountToken", required: true, inputMode: "numeric" },
      { key: "accountConfirm", required: true, inputMode: "numeric" },
      { key: "ifsc", placeholder: true, required: true },
      { key: "accountType", type: "select", required: true, localized: true, options: ["Savings", "Current", "Salary"] },
      { key: "paymentMode", type: "select", localized: true, options: ["Bank Transfer", "Cheque", "Cash"] },
    ],
  },
  {
    id: "background",
    fields: [],
    repeaters: [
      {
        key: "education",
        empty: { level: "", degree: "", institute: "", passingYear: "", score: "" },
        fields: [
          { key: "level", type: "select", options: pick("PL_EDU_LEVEL") },
          { key: "degree" },
          { key: "institute" },
          { key: "passingYear", inputMode: "numeric" },
          { key: "score" },
        ],
      },
      {
        key: "experience",
        empty: { employer: "", designation: "", fromDate: "", toDate: "", lastCtc: "", reasonForLeaving: "", prevUan: "" },
        fields: [
          { key: "employer" },
          { key: "designation" },
          { key: "fromDate", type: "date" },
          { key: "toDate", type: "date" },
          { key: "lastCtc", inputMode: "numeric" },
          { key: "prevUan", inputMode: "numeric" },
          { key: "reasonForLeaving", wide: true },
        ],
      },
    ],
  },
  {
    id: "job",
    fields: [
      { key: "designation", required: true },
      { key: "department", required: true },
      { key: "location", required: true },
      { key: "manager", type: "manager", required: true },
      { key: "joiningDate", type: "date", required: true },
      { key: "basicSalary", hint: true, type: "money", currencyKey: "salaryCurrency", wide: true },
      { key: "workerClass", type: "select", required: true, options: pick("PL_WORKER_CLASS") },
      { key: "workerCategory", hint: true, type: "select", localized: true, options: ["PERM", "CONTRACT", "THIRD_PARTY_EMP", "THIRD_PARTY_HELPER", "TRAINEE_DET", "TRAINEE_GET"] },
      { key: "status", type: "select", localized: true, options: ["Active", "Probation", "On Leave", "Notice", "Inactive"] },
      { key: "assignedShift", type: "select", localized: true, options: ["A", "B", "C", "GENERAL", "AUTO_DETECT"] },
      { key: "otEligibility", type: "select", localized: true, options: ["ALL_DAYS", "REST_HOLIDAYS_ONLY", "NONE"] },
      { key: "salaryLocationScope", type: "select", localized: true, options: ["PLANT", "HO"] },
      { key: "hasRestDays", type: "checkbox" },
      { key: "effectiveFrom", type: "date" },
      { key: "changeReason", wide: true },
    ],
  },
  {
    id: "site",
    fields: [
      { key: "medicalExamDate", type: "date" },
      { key: "fitnessStatus", type: "select", localized: true, options: ["Fit", "Fit with restrictions", "Unfit", "Pending"] },
      { key: "safetyInductionDate", type: "date" },
      { key: "biometricEnrolId" },
      { key: "accessCardNo" },
      { key: "lockerNo" },
      { key: "transportRoute" },
      { key: "uniformSize", type: "select", options: ["XS", "S", "M", "L", "XL", "XXL"] },
      { key: "canteenEligible", type: "checkbox" },
    ],
  },
];

/** Validation rules: identical to the classic wizard's TAB_RULES. */
export const FORM_RULES: Record<string, FieldRule[]> = {
  identity: [
    { key: "employeeCode", label: "Employee Code", required: true, minLength: 1 },
    { key: "firstName", label: "First Name", required: true, minLength: 1 },
    { key: "lastName", label: "Last Name", required: true, minLength: 1 },
    { key: "gender", label: "Gender", required: true },
    { key: "dateOfBirth", label: "Date of Birth", required: true, type: "date" },
  ],
  family: [],
  contact: [
    { key: "mobile", label: "Primary Mobile", required: true, type: "phone" },
    { key: "personalEmail", label: "Personal Email", required: true, type: "email" },
    { key: "officialEmail", label: "Work Email", type: "email" },
    { key: "emergencyName", label: "Emergency Contact Name", required: true, minLength: 2 },
    { key: "emergencyPhone", label: "Emergency Contact Phone", required: true, type: "phone" },
    { key: "presentAddr1", label: "Present Address Line 1", required: true, minLength: 3 },
    { key: "presentCity", label: "City", required: true, minLength: 2 },
    { key: "presentState", label: "State", required: true },
    { key: "presentPin", label: "PIN Code", required: true, type: "pin" },
  ],
  statutory: [
    { key: "panToken", label: "PAN Number", type: "pan" },
    { key: "aadhaarToken", label: "Aadhaar Number", type: "aadhaar" },
    { key: "uan", label: "UAN (Universal Account Number)", type: "uan" },
    { key: "esiIp", label: "ESI IP Number", type: "esiIp" },
    { key: "bankName", label: "Bank Name", required: true, minLength: 2 },
    { key: "accountToken", label: "Account Number", required: true, minLength: 9, maxLength: 18 },
    { key: "accountConfirm", label: "Confirm Account Number", required: true, matchKey: "accountToken", matchLabel: "Account Number" },
    { key: "ifsc", label: "IFSC Code", required: true, type: "ifsc" },
    { key: "accountType", label: "Account Type", required: true },
  ],
  background: [],
  job: [
    { key: "department", label: "Department", required: true },
    { key: "designation", label: "Designation", required: true, minLength: 2 },
    { key: "joiningDate", label: "Date of Joining", required: true, type: "date" },
    { key: "manager", label: "Reporting Manager", required: true, minLength: 2 },
    { key: "location", label: "Work Location", required: true },
    { key: "workerClass", label: "Worker Class", required: true },
  ],
  site: [],
};

export const ALL_FORM_RULES = Object.values(FORM_RULES).flat();

/** Empty values for a new employee. No invented defaults: every field starts blank or neutral. */
export function emptyEmployeeValues(today: string, currency = "INR"): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const section of FORM_SECTIONS) {
    for (const field of section.fields) values[field.key] = field.type === "checkbox" ? false : "";
    for (const repeater of section.repeaters ?? []) values[repeater.key] = [];
  }
  return {
    ...values,
    nationality: "Indian",
    presentCountry: "India",
    permanentSameAsPresent: true,
    accountType: "Savings",
    paymentMode: "Bank Transfer",
    joiningDate: today,
    effectiveFrom: today,
    status: "Active",
    workerCategory: "PERM",
    hasRestDays: true,
    otEligibility: "ALL_DAYS",
    salaryLocationScope: "PLANT",
    assignedShift: "GENERAL",
    canteenEligible: true,
    // The organisation's own currency until someone picks another.
    salaryCurrency: currency,
  };
}
