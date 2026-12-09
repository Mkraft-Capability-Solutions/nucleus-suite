import type { DaySummary, FieldVisit } from "./visits";

/** Response shapes of /api/v1/field-visits, shared by the module and the screen. */

export type FieldScope = "all" | "team" | "self";
export type FieldViewer = { employeeId: string | null; scope: FieldScope; canWrite: boolean; canReview: boolean; canViewTeam: boolean };
export type MyDay = { view: "mine"; viewer: FieldViewer; date: string; today: string; visits: FieldVisit[]; summary: DaySummary };
export type TeamMember = { employeeId: string; name: string; employeeCode: string | null; summary: DaySummary; visits: FieldVisit[] };
export type TeamDay = { view: "team"; viewer: FieldViewer; date: string; today: string; scope: FieldScope; members: TeamMember[] };
