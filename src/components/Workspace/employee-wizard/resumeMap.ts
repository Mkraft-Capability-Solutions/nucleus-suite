import { picklists, type PicklistCode } from "@/lib/picklists";
import type { ResumeExtraction } from "@/lib/resume/extract";
import { FIELD_BY_KEY, ROW_GROUPS, emptyRow, initialValues, type FormValues, type Row, type RowGroupId, type Rows } from "./fields";

/** A resume value that differs from what the person already typed: applied only when they confirm. */
export type ResumeConflict = { key: string; current: string; proposed: string };

/** Something the resume holds that has no field in this form (shown, never silently dropped). */
export type ResumeExtra = { id: "linkedin" | "github" | "skills" | "languages" | "experience" | "notice" | "currentCtc" | "expectedCtc" | "aadhaarMasked" | "phoneIntl"; value: string };

export type ResumeApplyResult = {
  values: FormValues;
  rows: Rows;
  /** Field keys filled from the resume. */
  filled: string[];
  /** Rows added per group. */
  rowsAdded: Partial<Record<RowGroupId, number>>;
  conflicts: ResumeConflict[];
  extras: ResumeExtra[];
};

function picklistValue(code: PicklistCode, raw: string): string {
  const needle = raw.trim().toLowerCase();
  if (!needle) return "";
  const hit = picklists[code].values.find((entry) => entry.value === needle || entry.label.toLowerCase() === needle || entry.value === needle.replace(/\s+/g, "_"));
  return hit?.value ?? "";
}

/** Proposed scalar values keyed by wizard field. Only values valid for the field's type are proposed. */
export function proposeValues(found: ResumeExtraction): Record<string, string> {
  const proposals: Record<string, string> = {
    firstName: found.firstName,
    middleName: found.middleName,
    lastName: found.lastName,
    fullLegalName: found.fullName,
    personalEmail: found.email,
    mobile: found.mobileIn,
    altMobile: found.altMobileIn,
    dateOfBirth: found.dateOfBirth,
    gender: found.gender,
    maritalStatus: picklistValue("PL_MARITAL_STATUS", found.maritalStatus),
    fatherName: found.fatherName,
    nationality: picklistValue("PL_NATIONALITY", found.nationality),
    motherTongue: picklistValue("PL_LANGUAGE", found.motherTongue),
    presentAddr1: found.address.line1,
    presentCity: found.address.city,
    presentState: picklistValue("PL_STATE", found.address.state),
    presentPin: found.address.pincode,
    presentCountry: picklistValue("PL_COUNTRY", found.address.country),
    panToken: found.pan,
    aadhaarToken: found.aadhaar,
    passportToken: found.passport,
    designation: found.currentDesignation,
  };
  return Object.fromEntries(Object.entries(proposals).filter(([key, value]) => value && FIELD_BY_KEY.has(key)));
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Merge resume findings into the form. Empty fields (or fields still at their policy default) are
 * filled; fields the person already typed are never overwritten and come back as conflicts.
 * Education and work-history rows are appended unless an equivalent row already exists.
 */
export function applyResume(values: FormValues, rows: Rows, found: ResumeExtraction, today: string): ResumeApplyResult {
  const defaults = initialValues(today);
  const next: FormValues = { ...values };
  const filled: string[] = [];
  const conflicts: ResumeConflict[] = [];
  for (const [key, proposed] of Object.entries(proposeValues(found))) {
    const current = String(values[key] ?? "");
    if (!current.trim() || current === String(defaults[key] ?? "")) { next[key] = proposed; filled.push(key); }
    else if (!same(current, proposed)) conflicts.push({ key, current, proposed });
  }

  const nextRows: Rows = { ...rows };
  const rowsAdded: Partial<Record<RowGroupId, number>> = {};
  const append = (groupId: RowGroupId, incoming: Row[], isDuplicate: (existing: Row, row: Row) => boolean) => {
    const group = ROW_GROUPS.find((item) => item.id === groupId);
    if (!group) return;
    const room = group.max - nextRows[groupId].length;
    const fresh = incoming.filter((row) => !nextRows[groupId].some((existing) => isDuplicate(existing, row))).slice(0, Math.max(0, room));
    if (fresh.length === 0) return;
    nextRows[groupId] = [...nextRows[groupId], ...fresh.map((row) => ({ ...emptyRow(group), ...row }))];
    rowsAdded[groupId] = fresh.length;
  };
  const highestYear = Math.max(0, ...found.education.map((row) => Number(row.year) || 0));
  append("education", found.education.map((row) => ({
    level: row.level, degree: row.degree, institute: row.institute, passingYear: row.year, score: row.score,
    isHighest: highestYear > 0 && Number(row.year) === highestYear && found.education.findIndex((item) => Number(item.year) === highestYear) === found.education.indexOf(row),
  })), (a, b) => same(String(a.degree), String(b.degree)) && String(a.passingYear) === String(b.passingYear));
  append("experience", found.experience.map((job) => ({ employer: job.company, designation: job.title, fromDate: job.from, toDate: job.to })),
    (a, b) => same(String(a.employer), String(b.employer)) && same(String(a.designation), String(b.designation)));

  const extras: ResumeExtra[] = [];
  const push = (id: ResumeExtra["id"], value: string) => { if (value) extras.push({ id, value }); };
  push("linkedin", found.linkedin);
  push("github", found.github);
  push("experience", found.totalExperienceYears);
  push("skills", found.skills.join(", "));
  push("languages", found.languages.join(", "));
  push("notice", found.noticePeriod);
  push("currentCtc", found.currentCtc);
  push("expectedCtc", found.expectedCtc);
  push("aadhaarMasked", found.aadhaarMasked);
  if (found.phone && !found.mobileIn) push("phoneIntl", found.phone);
  return { values: next, rows: nextRows, filled, rowsAdded, conflicts, extras };
}
