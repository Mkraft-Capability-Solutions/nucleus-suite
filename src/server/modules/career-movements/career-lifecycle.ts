/**
 * Pure rules for the employee career lifecycle across a group of companies.
 *
 * A stint is one period in one company, industry, plant and role. The movement an
 * employee made is never stored separately: it is read from two consecutive
 * stints, so correcting a stint can never leave a stale "moved from" behind.
 * Kept free of `server-only` so the rules can be unit tested directly.
 */

export const CAREER_MOVEMENT_TYPES = [
  { value: "hire", label: "Hire into the group" },
  { value: "transfer", label: "Inter-company transfer" },
  { value: "promotion", label: "Promotion" },
  { value: "secondment", label: "Secondment" },
  { value: "redeployment", label: "Redeployment" },
  { value: "demotion", label: "Demotion" },
  { value: "rehire", label: "Rehire" },
] as const;

export type CareerMovementType = (typeof CAREER_MOVEMENT_TYPES)[number]["value"];

export function careerMovementLabel(value: string): string {
  return CAREER_MOVEMENT_TYPES.find((entry) => entry.value === value)?.label ?? value;
}

export type CareerStint = {
  id: string;
  employeeId: string;
  movementType: string;
  groupCompany: string;
  legalEntityId: string | null;
  industry: string;
  plant: string | null;
  location: string | null;
  country: string | null;
  department: string | null;
  jobTitle: string;
  grade: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string | null;
};

export type CareerChange = "company" | "industry" | "plant" | "location" | "country" | "department" | "role";

export type CareerMove = CareerStint & {
  /** In force on `asOf`. */
  current: boolean;
  /** Recorded ahead of time: starts after `asOf`. */
  scheduled: boolean;
  /** The stint this one followed, or null for the first stint on record. */
  previous: {
    groupCompany: string;
    industry: string;
    plant: string | null;
    location: string | null;
    country: string | null;
    department: string | null;
    jobTitle: string;
  } | null;
  /** What changed against the previous stint. Empty for the first stint. */
  changes: CareerChange[];
  /** Whole days in the stint, up to `asOf` while it is still current. */
  tenureDays: number;
  tenureLabel: string;
};

const DAY_MS = 86_400_000;

function dayNumber(isoDate: string): number {
  return Math.floor(Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS);
}

export function addDays(isoDate: string, days: number): string {
  return new Date((dayNumber(isoDate) + days) * DAY_MS).toISOString().slice(0, 10);
}

export function tenureLabel(days: number): string {
  if (days < 31) return `${days} day${days === 1 ? "" : "s"}`;
  const totalMonths = Math.floor(days / 30.4375);
  const years = Math.floor(totalMonths / 12);
  const months = totalMonths % 12;
  const parts: string[] = [];
  if (years > 0) parts.push(`${years} yr${years === 1 ? "" : "s"}`);
  if (months > 0) parts.push(`${months} mo`);
  return parts.join(" ") || "1 mo";
}

function differs(left: string | null, right: string | null): boolean {
  return (left ?? "").trim().toLowerCase() !== (right ?? "").trim().toLowerCase();
}

/**
 * Annotate one employee's stints with what they moved from and how long each lasted.
 * Input order does not matter; output is oldest first.
 */
export function deriveCareerMoves(stints: readonly CareerStint[], asOf: string): CareerMove[] {
  const ordered = [...stints].sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom));
  return ordered.map((stint, index) => {
    const before = index > 0 ? ordered[index - 1]! : null;
    const closed = stint.effectiveTo !== null && stint.effectiveTo < asOf;
    const end = closed ? stint.effectiveTo! : asOf;
    const tenureDays = Math.max(0, dayNumber(end) - dayNumber(stint.effectiveFrom) + (closed ? 1 : 0));
    const changes: CareerChange[] = [];
    if (before) {
      if (differs(before.groupCompany, stint.groupCompany)) changes.push("company");
      if (differs(before.industry, stint.industry)) changes.push("industry");
      if (differs(before.plant, stint.plant)) changes.push("plant");
      if (differs(before.location, stint.location)) changes.push("location");
      if (differs(before.country, stint.country)) changes.push("country");
      if (differs(before.department, stint.department)) changes.push("department");
      if (differs(before.jobTitle, stint.jobTitle)) changes.push("role");
    }
    const scheduled = stint.effectiveFrom > asOf;
    return {
      ...stint,
      current: !scheduled && (stint.effectiveTo === null || stint.effectiveTo >= asOf),
      scheduled,
      previous: before
        ? {
            groupCompany: before.groupCompany,
            industry: before.industry,
            plant: before.plant,
            location: before.location,
            country: before.country,
            department: before.department,
            jobTitle: before.jobTitle,
          }
        : null,
      changes,
      tenureDays,
      tenureLabel: tenureLabel(tenureDays),
    };
  });
}

/**
 * Why a new stint cannot follow the employee's latest one, or "" when it can.
 * The history is incremental: a stint may only start after the latest one began,
 * because inserting into the middle would silently rewrite what the employee
 * "moved from" for every later move.
 */
export function nextStintRefusal(latest: Pick<CareerStint, "effectiveFrom" | "effectiveTo"> | null, effectiveFrom: string): string {
  if (!latest) return "";
  if (effectiveFrom <= latest.effectiveFrom) {
    return `A new stint must start after the current one, which began on ${latest.effectiveFrom}. The lifecycle is recorded in order; correct an earlier stint rather than inserting before it.`;
  }
  if (latest.effectiveTo !== null && effectiveFrom <= latest.effectiveTo) {
    return `The previous stint runs until ${latest.effectiveTo}. A new stint must start after that date.`;
  }
  return "";
}

export type CareerSummary = {
  employeesTracked: number;
  stints: number;
  movesLast12Months: number;
  crossCompanyMoves: number;
  crossIndustryMoves: number;
  companies: Array<{ name: string; industry: string; headcount: number }>;
  industries: Array<{ name: string; headcount: number }>;
};

/** Tenant-level view over already-derived moves. Headcount counts current stints only. */
export function summarizeCareerMoves(moves: readonly CareerMove[], asOf: string): CareerSummary {
  const yearAgo = addDays(asOf, -365);
  const employees = new Set(moves.map((move) => move.employeeId));
  const companies = new Map<string, { name: string; industry: string; headcount: number }>();
  const industries = new Map<string, number>();
  let movesLast12Months = 0;
  let crossCompanyMoves = 0;
  let crossIndustryMoves = 0;
  for (const move of moves) {
    if (move.previous) {
      if (move.effectiveFrom >= yearAgo && move.effectiveFrom <= asOf) movesLast12Months += 1;
      if (move.changes.includes("company")) crossCompanyMoves += 1;
      if (move.changes.includes("industry")) crossIndustryMoves += 1;
    }
    if (move.current) {
      const key = move.groupCompany.trim().toLowerCase();
      const entry = companies.get(key) ?? { name: move.groupCompany, industry: move.industry, headcount: 0 };
      entry.headcount += 1;
      companies.set(key, entry);
      industries.set(move.industry, (industries.get(move.industry) ?? 0) + 1);
    }
  }
  return {
    employeesTracked: employees.size,
    stints: moves.length,
    movesLast12Months,
    crossCompanyMoves,
    crossIndustryMoves,
    companies: [...companies.values()].sort((left, right) => right.headcount - left.headcount || left.name.localeCompare(right.name)),
    industries: [...industries.entries()]
      .map(([name, headcount]) => ({ name, headcount }))
      .sort((left, right) => right.headcount - left.headcount || left.name.localeCompare(right.name)),
  };
}
