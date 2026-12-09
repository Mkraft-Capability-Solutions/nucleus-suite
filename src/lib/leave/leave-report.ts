/** Shapes of GET /api/v1/leave/report (src/server/modules/leave-ops/report.ts) and its CSV export, shared by client and server. */

export const LEAVE_REPORT_BUCKETS = ["approved", "pending", "rejected"] as const;
export type LeaveReportBucket = (typeof LEAVE_REPORT_BUCKETS)[number];

export type LeaveReportMonth = { month: string; approved: number; pending: number; rejected: number; requests: number };
export type LeaveReportType = { leaveType: string; name: string; days: number; requests: number };
export type LeaveReport = {
  from: string;
  to: string;
  scope: "tenant" | "self";
  months: LeaveReportMonth[];
  types: LeaveReportType[];
  totals: { approvedDays: number; pendingDays: number; rejectedDays: number; requests: number; employees: number };
};

export type LeaveReportCsvHeaders = { month: string; approved: string; pending: string; rejected: string; requests: string };

function csvCell(value: string | number): string {
  const text = String(value);
  // Neutralise spreadsheet formula injection, then quote.
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** CSV of the monthly rows; header labels arrive already localized. */
export function leaveReportCsv(report: LeaveReport, headers: LeaveReportCsvHeaders, monthLabel: (month: string) => string): string {
  const lines = [[headers.month, headers.approved, headers.pending, headers.rejected, headers.requests].map(csvCell).join(",")];
  for (const m of report.months) lines.push([monthLabel(m.month), m.approved, m.pending, m.rejected, m.requests].map(csvCell).join(","));
  return `${lines.join("\r\n")}\r\n`;
}
