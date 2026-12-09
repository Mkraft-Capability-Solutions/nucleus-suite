/**
 * What the assistant's report builder can report on: subjects, the figures each one holds and the slices it
 * supports. No SQL and no server imports, so the knowledge sync, the tool declarations and the report tools all
 * read the same catalogue. `src/server/ai/nucleus/report-tools.ts` holds the SQL for every measure listed here and
 * a test keeps the two in step.
 */

export const REPORT_SUBJECTS = ["workforce", "payroll", "attendance", "leave", "expatriate", "movement", "documents", "recruitment"] as const;
export type ReportSubject = (typeof REPORT_SUBJECTS)[number];
export const REPORT_DIMENSIONS = ["legal_entity", "parent_entity", "cost_centre", "project", "department", "location", "currency", "month"] as const;
export type ReportDimension = (typeof REPORT_DIMENSIONS)[number];
/** Slices a report can also be filtered by (a value of that slice, matched by name). */
export const REPORT_FILTERS = ["department", "location", "cost_centre", "project", "currency"] as const;
export type ReportFilter = (typeof REPORT_FILTERS)[number];

export const DIMENSION_LABEL: Readonly<Record<ReportDimension, string>> = {
  legal_entity: "Legal entity", parent_entity: "Parent entity", cost_centre: "Cost centre", project: "Project",
  department: "Department", location: "Location", currency: "Currency", month: "Month",
};

export type CatalogMeasure = { key: string; label: string; kind: "number" | "money" };
export type CatalogSubject = { title: string; about: string; origin: string; dimensions: readonly ReportDimension[]; measures: readonly CatalogMeasure[] };

const n = (key: string, label: string): CatalogMeasure => ({ key, label, kind: "number" });
const m = (key: string, label: string): CatalogMeasure => ({ key, label, kind: "money" });

export const REPORT_CATALOG: Readonly<Record<ReportSubject, CatalogSubject>> = {
  workforce: {
    title: "Workforce", about: "Headcount as of today, with joiners in the window.", origin: "Employee records (employees)", dimensions: REPORT_DIMENSIONS,
    measures: [n("headcount", "Headcount"), n("active", "Active"), n("joined", "Joined in window"), n("expatriates", "Expatriates")],
  },
  payroll: {
    title: "Payroll", about: "Pay from finalised and draft payroll runs in the window, in the run's currency.", origin: "Payroll run lines (payroll_run_employees)", dimensions: REPORT_DIMENSIONS,
    measures: [m("gross", "Gross pay"), m("deductions", "Deductions"), m("net", "Net pay"), n("payslips", "Payslips"), n("employees", "Employees paid")],
  },
  attendance: {
    title: "Attendance", about: "Daily attendance in the window.", origin: "Daily attendance (attendance_days)", dimensions: REPORT_DIMENSIONS,
    measures: [n("attendance_rate", "Attendance %"), n("present", "Present days"), n("half_day", "Half days"), n("absent", "Absent days"), n("on_leave", "Leave days"), n("overtime_hours", "Overtime hours")],
  },
  leave: {
    title: "Leave", about: "Leave requests starting in the window.", origin: "Leave requests (leave_requests)", dimensions: REPORT_DIMENSIONS,
    measures: [n("requests", "Requests"), n("approved_days", "Approved days"), n("pending", "Pending requests"), n("rejected", "Rejected requests")],
  },
  expatriate: {
    title: "Expatriates and visas", about: "Expatriate staff, their visas and work permits as of today.", origin: "Employee master, visa section (employees)", dimensions: REPORT_DIMENSIONS,
    measures: [n("expatriates", "Expatriates"), n("visas_on_file", "Visas on file"), n("expiring_60", "Visas expiring in 60 days"), n("expired", "Visas expired"), n("work_permits", "Work permits")],
  },
  movement: {
    title: "Career movement", about: "Joins, promotions, transfers and moves between companies effective in the window.", origin: "Job history (employee_job_history)", dimensions: REPORT_DIMENSIONS,
    measures: [n("movements", "Movements"), n("joined", "Joined"), n("promotions", "Promotions"), n("transfers", "Transfers"), n("group_moves", "Moves between companies"), n("other", "Other changes")],
  },
  documents: {
    title: "Document vault", about: "Employee documents added in the window, with expiries.", origin: "Employee documents (employee_documents)", dimensions: REPORT_DIMENSIONS,
    measures: [n("documents", "Documents"), n("employees", "Employees covered"), n("expiring_60", "Expiring in 60 days"), n("expired", "Expired")],
  },
  recruitment: {
    title: "Recruitment", about: "Applications against requisitions received in the window.", origin: "Applications against requisitions (applications)", dimensions: ["department", "location", "month"],
    measures: [n("applications", "Applications"), n("in_pipeline", "In pipeline"), n("offers", "Offers"), n("hired", "Hired"), n("rejected", "Rejected or withdrawn")],
  },
};
