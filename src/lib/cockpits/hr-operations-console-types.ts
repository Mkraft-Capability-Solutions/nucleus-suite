/** HR Operations Console payload, shared by the cockpit service and its screen. */
import type { Source } from "@/lib/cockpits/source-types";

export type SlaState = "breached" | "due_today" | "within" | "unknown";

export type ApprovalItem = {
  id: string;
  queue: string;
  type: string;
  requester: string;
  reference: string;
  status: string;
  createdAt: string | null;
  ageDays: number | null;
  dueOn: string | null;
  dueBasis: string;
  sla: SlaState;
  href: string;
};

export type FunnelStage = { label: string; value: number };

export type MatrixView = { rows: string[]; columns: string[]; values: Array<Array<number | null>> };

export type PeopleMoment = { kind: "birthday" | "anniversary" | "confirmation" | "return"; name: string; date: string; years: number | null };

export type RenewalItem = { kind: "visa" | "work_permit" | "document"; subject: string; detail: string | null; expiresOn: string; daysLeft: number };

/** The operational "today" picture (S2 second KPI row, renewals and people moments). */
export type HrTodayView = {
  activeHeadcount: number;
  presentToday: number;
  onLeaveToday: number;
  absentNoRecord: number;
  joiningThisWeek: number;
  exitsInNotice: number;
  /** Share of the required employee-master fields that are filled, across active employees (percent). */
  completenessPercent: number | null;
  renewals: RenewalItem[];
  moments: PeopleMoment[];
  /** Operational exceptions read from live records: kind → count (zero kinds are kept, so the card can say "none"). */
  anomalies: Array<{ kind: "payroll_open" | "payroll_high" | "attendance_exception" | "absence_streak" | "leave_undecided_soon"; count: number }>;
};

export type HrOperationsConsolePayload = {
  generatedAt: string;
  today: string;
  kpis: {
    pendingApprovals: Source<number | null>;
    breachedItems: Source<number | null>;
    oldestQueueAgeDays: Source<number | null>;
    dayOneReady: Source<number | null>;
  };
  approvals: Source<{ items: ApprovalItem[]; queues: string[]; ageingNote: string }>;
  onboardingFunnel: Source<{ stages: FunnelStage[]; note: string }>;
  absenceDensity: Source<MatrixView & { note: string }>;
  helpdeskByCategory: Source<Array<{ label: string; value: number }>>;
  workforceToday: Source<HrTodayView | null>;
  unavailableSources: Array<{ name: string; message: string }>;
};
