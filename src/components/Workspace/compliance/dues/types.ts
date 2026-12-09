/**
 * Response shape of GET /api/v1/statutory-dues (src/server/modules/statutory-dues/dues-service.ts), mirrored because
 * client code cannot import server modules. Money is integer minor units in decimal strings.
 */

export const SD_NS = "components.Workspace.StatutoryDues";

export const HEADS = ["tds", "pf", "esi", "pt", "lwf"] as const;
export type Head = (typeof HEADS)[number];
export type DueStatus = "pending" | "filed" | "late";

export type Challan = {
  id: string;
  key: string;
  challanReference: string;
  paidOn: string;
  amountPaidMinor: string;
  currency: string;
  bankReference: string | null;
  lateReason: string | null;
  recordedAt: string | null;
};

export type DueRow = {
  key: string;
  head: Head;
  level: "central" | "state";
  legalEntityId: string | null;
  legalEntityName: string | null;
  stateCode: string | null;
  currency: string;
  employeeMinor: string;
  employerMinor: string | null;
  totalMinor: string;
  employees: number;
  runs: Array<{ id: string; status: string; scope: string }>;
  provisional: boolean;
  dueDate: string | null;
  calendarItemId: string | null;
  calendarTitle: string | null;
  challan: Challan | null;
  status: DueStatus;
  overdueDays: number | null;
  paidLateDays: number | null;
  varianceMinor: string | null;
};

export type DueTotal = { head: Head; currency: string; totalMinor: string; paidMinor: string; outstandingMinor: string; count: number; late: number };

export type StatutoryDuesView = {
  asOf: string;
  period: string | null;
  periods: string[];
  rows: DueRow[];
  totals: DueTotal[];
  minorUnits: Record<string, number>;
  canRecord: boolean;
  notDeducted: Head[];
  employerComputed: boolean;
};

/** Client mirror of the server limits (dues-rules.ts CHALLAN_LIMITS). */
export const CHALLAN_LIMITS = { referenceMin: 3, referenceMax: 60, bankReferenceMax: 60, noteMax: 500, lateReasonMin: 20 } as const;
