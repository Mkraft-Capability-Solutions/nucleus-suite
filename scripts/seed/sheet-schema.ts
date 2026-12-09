/**
 * Schema of the consolidated seed master sheet (internal-docs/sheets/Nucleus_Seed_Master.xlsx).
 *
 * One definition per tab drives three things: the generated workbook header (row 1 = column names, row 2 = descriptions),
 * the Zod validation of every data row, and the mapping from the source workbooks used by `seed:sheet:build`.
 * Column type codes: t text, i integer, n number, d ISO date, y Y/N flag, h clock time (HH:MM). A trailing "?" = optional.
 */
import { z, type ZodTypeAny } from "zod";

export type ColType = "t" | "i" | "n" | "d" | "y" | "h";
export type Col = { name: string; type: ColType; optional: boolean; desc: string; src?: string };
export type SourceFile = "dataset" | "build" | "process";
export type Tab = {
  name: string;
  /** Natural-code key columns (unique per tab). */
  key: string[];
  cols: Col[];
  source?: { file: SourceFile; sheet: string };
  note: string;
};

/** [name, type code (with ?), source header (or "" when derived/none), description] */
type ColSpec = readonly [string, string, string, string];

/** Tabs that are not per company. */
const GLOBAL_TABS = new Set(["00_companies"]);

function tab(name: string, key: string[], note: string, source: Tab["source"], specs: ColSpec[]): Tab {
  const perCompany = !GLOBAL_TABS.has(name);
  const withCompany: ColSpec[] = perCompany ? [["company", "t", "", "Company slug (00_companies) this row belongs to"], ...specs] : specs;
  return {
    name, key: perCompany ? ["company", ...key] : key, note, source,
    cols: withCompany.map(([colName, code, src, desc]) => ({ name: colName, type: code.replace("?", "") as ColType, optional: code.endsWith("?"), desc, src: src || undefined })),
  };
}

const DS = (sheet: string): Tab["source"] => ({ file: "dataset", sheet });

export const TABS: readonly Tab[] = [
  tab("00_companies", ["slug"], "One row per company (tenant). profile selects the data profile: software (Shops & Establishment) or manufacturing (Factories Act).", undefined, [
    ["slug", "t", "", "Company slug, unique"], ["name", "t", "", "Company name"], ["domain", "t", "", "E-mail domain of its demo accounts"], ["industry", "t", "", "Industry"],
    ["demo", "y", "", "Y when this is a demo company (removable by seed:purge-demo)"], ["country", "t", "", "ISO country code"], ["currency", "t", "", "ISO currency"], ["timezone", "t", "", "IANA timezone"],
    ["headcount", "i", "", "Employee target"], ["profile", "t", "", "software / manufacturing"], ["owner_email", "t?", "", "Existing user that owns the company when it is created"],
    ["legal_name", "t?", "", "Registered name of the company's own legal entity when it differs from the company name"], ["entity", "t?", "", "Legal entity code of the demo workbook this company is loaded from (empty = generated workforce)"],
  ]),
  tab("01_legal_entities", ["code"], "Legal entities (companies) of the group.", DS("02_Legal_Entities"), [
    ["code", "t", "Entity code", "Natural code, e.g. LE-01"], ["name", "t", "Registered name", "Registered legal name"], ["cin", "t?", "CIN / LLPIN", "Corporate identity number"],
    ["registered_office", "t?", "Registered office", "City, state"], ["pan", "t?", "PAN", "Permanent account number"], ["pf_code", "t?", "PF / Labour code", "PF establishment code"],
    ["gstin", "t?", "GSTIN", "GST number"], ["financial_year", "t?", "Financial year", "Apr-Mar etc."], ["status", "t?", "Status", "Active / Inactive"],
  ]),
  tab("02_locations", ["code"], "Work locations (plants, offices).", DS("03_Locations"), [
    ["code", "t", "Location code", "Natural code, e.g. LOC-BLR"], ["name", "t", "Location name", "Display name"], ["entity", "t", "Entity", "Legal entity code (01_legal_entities)"],
    ["city", "t", "City", "City"], ["state", "t", "State", "State"], ["state_code", "t?", "State code", "Two-letter state code"], ["establishment_type", "t?", "Establishment type", "Office / Factory"],
    ["pin", "t?", "PIN", "Postal code"], ["factory_licence", "t?", "Factory licence", "Licence number"], ["pt_slab_set", "t?", "PT slab set", "Professional tax slab set"],
    ["lwf_set", "t?", "LWF set", "Labour welfare fund set"], ["payroll_group", "t?", "Payroll group", "Payroll group code"], ["factory_act", "y?", "Factory Act applies", "Y when the Factories Act applies"],
    ["timezone", "t?", "", "IANA timezone (defaults to the company timezone when empty)"],
  ]),
  tab("03_org_units", ["code"], "Organisation units / departments, parents before children.", DS("04_Org_Units"), [
    ["code", "t", "Org unit code", "Natural code, e.g. OU-111"], ["name", "t", "Org unit name", "Department name"], ["parent", "t?", "Parent", "Parent org unit code"],
    ["level", "i", "Level", "Depth in the hierarchy (1 = top)"], ["type", "t?", "Type", "Function / Sub-function"], ["primary_location", "t?", "Primary location", "Location code"], ["cost_centre", "t?", "Cost centre", "Cost centre code"],
  ]),
  tab("04_designations", ["code"], "Designations with band, grade rank and notice period.", DS("05_Designations"), [
    ["code", "t", "Designation code", "Natural code, e.g. DES-09"], ["title", "t", "Title", "Designation title"], ["band", "t", "Band", "Band letter (A-E, H, T)"],
    ["exempt_grace", "y?", "Exempt from grace deduction", "Y/N"], ["leave_band", "t?", "Leave band", "Leave band code"], ["overtime_default", "t?", "Overtime default", "All / None / RestDayHolidayOnly"],
    ["notice_days", "i?", "Notice period (days)", "Notice period"], ["grade_rank", "i", "Grade rank", "Numeric seniority (higher = senior)"], ["default_leave_scheme", "t?", "Default leave scheme", "Leave scheme code"],
  ]),
  tab("05_worker_classes", ["code"], "Worker classes (permanent, contract, third party...).", DS("06_Worker_Classes"), [
    ["code", "t", "Class code", "Natural code, e.g. WC-PERM"], ["label", "t", "Label", "Display label"], ["has_rest_days", "y", "Has rest days", "Y/N"], ["rest_day_pattern", "t?", "Rest day pattern", "Pattern text"],
    ["wage_type", "t?", "Wage type", "Monthly / Daily / ..."], ["overtime_eligibility", "t?", "Overtime eligibility", "All / None / RestDayHolidayOnly"], ["leave_eligible", "t?", "Leave eligible", "Y/N"],
    ["statutory_set", "t?", "Statutory set", "Statutory components"], ["obligation", "t?", "Obligation", "Direct / Principal Employer ..."],
  ]),
  tab("06_shifts", ["code"], "Shift masters.", DS("07_Shifts"), [
    ["code", "t", "Shift code", "Natural code, e.g. SH-A"], ["name", "t", "Shift name", "Display name"], ["group", "t?", "Shift group", "Shift group"], ["start", "h", "Start", "Start time HH:MM"], ["end", "h", "End", "End time HH:MM"],
    ["duration_min", "i", "Duration (min)", "Scheduled minutes"], ["break_paid_min", "i?", "Break — recorded, paid (min)", "Paid break minutes"], ["break_deducted_min", "i?", "Break — deducted (min)", "Deducted break minutes"],
    ["crosses_midnight", "y", "Crosses midnight", "Y/N"], ["half_day_below_min", "i?", "Half day if net below (min)", "Half-day threshold"], ["absent_below_min", "i?", "Absent if net below (min)", "Absent threshold"],
    ["ot_after_min", "i?", "OT starts after (min)", "Overtime threshold"], ["auto_detect", "y?", "Auto detect enabled", "Y/N"],
    ["window_earliest", "h?", "Inference window — earliest in", "Earliest in-punch that infers this shift"], ["window_latest", "h?", "Inference window — latest in", "Latest in-punch that infers this shift"],
  ]),
  tab("07_attendance_rules", ["shift_hours"], "Attendance thresholds per shift length.", DS("08_Attendance_Rules"), [
    ["shift_hours", "i", "Shift hours", "Shift length in hours"], ["half_day_below_min", "i", "Half day if net below (min)", "Half-day threshold"], ["absent_below_min", "i", "Absent if net below (min)", "Absent threshold"],
    ["grace_in_min", "i?", "Grace in (min)", "Late-in grace"], ["grace_out_min", "i?", "Grace out (min)", "Early-out grace"], ["late_allowed_per_month", "i?", "Late instances allowed per month", "Lates before deduction"],
    ["long_night_after", "h?", "Long night finishes after", "Clock time"], ["next_day_relief_until", "h?", "Next-day relief until", "Clock time"],
  ]),
  tab("08_holidays", ["date", "name"], "Holiday calendar; applicable_locations is a comma list of location codes.", DS("09_Holiday_Calendar"), [
    ["date", "d", "Date", "ISO date"], ["name", "t", "Holiday", "Holiday name"], ["applicable_locations", "t", "Applicable locations", "Comma-separated location codes"], ["type", "t?", "Type", "Festival / National ..."],
  ]),
  tab("09_sanctioned_manpower", ["code"], "Approved strength per org unit, designation and location.", DS("10_Sanctioned_Manpower"), [
    ["code", "t", "Record", "Natural code, e.g. SM-001"], ["org_unit", "t", "Org unit", "Org unit code"], ["designation", "t", "Designation", "Designation code"], ["location", "t", "Location", "Location code"],
    ["sanctioned", "i", "Sanctioned", "Sanctioned count"], ["filled", "i?", "Filled", "Filled count in the source"], ["open_requisitions", "i?", "Open requisitions", "Open requisitions"],
    ["effective_from", "d", "Effective from", "ISO date"],
  ]),
  tab("10_positions", ["code"], "Positions (filled and vacant).", DS("11_Positions"), [
    ["code", "t", "Position code", "Natural code, e.g. POS-2214"], ["title", "t", "Title", "Position title"], ["org_unit", "t", "Org unit", "Org unit code"], ["location", "t", "Location", "Location code"],
    ["grade", "t?", "Grade", "Band letter"], ["cost_centre", "t?", "Cost centre", "Cost centre code"], ["status", "t?", "Status", "Filled / Vacant"], ["incumbent", "t?", "Current incumbent", "Archetype code"],
    ["last_incumbent", "t?", "Last incumbent", "Archetype code"], ["vacated_on", "d?", "Vacated on", "ISO date"],
  ]),
  tab("11_employee_archetypes", ["code"], "Employee archetypes: the workforce is distributed over these in proportion (every archetype is used at least once).", DS("12_Employees"), [
    ["code", "t", "Employee code", "Archetype code, e.g. E1018"], ["name", "t", "Full name", "Archetype name (documentation only)"], ["entity", "t", "Entity", "Legal entity code"],
    ["location", "t", "Location", "Location code"], ["org_unit", "t", "Org unit", "Org unit code"], ["designation", "t", "Designation", "Designation code"], ["worker_class", "t", "Worker class", "Worker class code"],
    ["default_shift", "t?", "Default shift", "Shift code"], ["manager", "t?", "Manager code", "Archetype code of the manager"], ["status", "t?", "Status", "Active / Separated ..."],
    ["rest_day_applicable", "y?", "Rest day applicable", "Y/N"], ["ot_eligible", "y?", "OT eligible", "Y/N"], ["leave_scheme", "t?", "Leave scheme", "Leave scheme code"],
    ["trainee_type", "t?", "Trainee type", "GET / DET ..."], ["grade_rank", "i?", "Grade rank", "Numeric seniority"],
    ["gender", "t?", "Gender", "M / F (workbook employees only)"], ["dob", "d?", "Date of birth", "ISO date (workbook employees only)"], ["doj", "d?", "Date of joining", "ISO date (workbook employees only)"],
    ["payroll_group", "t?", "Payroll group", "Payroll group code"], ["vendor", "t?", "Vendor", "Contractor vendor code (35_vendors)"], ["uan", "t?", "UAN (dummy)", "Dummy UAN"],
    ["bank_last4", "t?", "Bank a/c last 4", "Masked bank account"], ["employment_category", "t?", "Employment category", "Category text"], ["erp_key", "t?", "ERP employee key", "Key in the ERP"],
  ]),
  tab("12_salary_structures", ["code"], "Salary structure per archetype (INR, whole rupees).", DS("13_Salary_Structure"), [
    ["code", "t", "Employee code", "Archetype code"], ["wage_type", "t?", "Wage type", "Monthly / Daily ..."], ["basic", "n?", "Basic (INR)", "Basic"], ["da", "n?", "DA (INR)", "Dearness allowance"],
    ["hra", "n?", "HRA (INR)", "House rent allowance"], ["conveyance", "n?", "Conveyance (INR)", "Conveyance"], ["special", "n?", "Special allowance (INR)", "Special allowance"], ["monthly_gross", "n?", "Monthly gross (INR)", "Gross"],
  ]),
  tab("13_leave_types", ["code"], "Leave types.", DS("14_Leave_Types"), [
    ["code", "t", "Leave type", "Natural code, e.g. EL"], ["name", "t", "Name", "Display name"], ["unit", "t?", "Unit", "Day / Hour"], ["accrual", "t?", "Accrual", "Accrual description"],
    ["carry_forward", "t?", "Carry forward", "Carry-forward rule"], ["year_end_action", "t?", "Year-end action", "Encash / Lapse"], ["max_per_month", "i?", "Max per month", "Availing cap"],
    ["cannot_combine_with", "t?", "Cannot be combined with", "Comma list of leave types"], ["expiry_rule", "t?", "Expiry rule", "Expiry text"], ["applies_to_bands", "t?", "Applies to bands", "Comma list of leave bands"],
  ]),
  tab("14_leave_policies", ["code"], "Leave accrual policies per band and leave type.", DS("15_Leave_Accrual_Policy"), [
    ["code", "t", "Policy code", "Natural code, e.g. LP-01"], ["leave_band", "t", "Leave band", "Leave band"], ["leave_type", "t", "Leave type", "Leave type code"], ["annual_days", "n", "Annual days", "Days per year"],
    ["frequency", "t?", "Accrual frequency", "Annual / Monthly"], ["days_per_period", "n?", "Days per period", "Days credited per period"], ["wait_months", "i?", "Eligibility wait (months)", "Months before eligibility"],
    ["credit_date", "t?", "Credit date", "Credit date text"], ["leave_scheme", "t?", "Leave scheme", "Leave scheme code"], ["monthly_cap", "i?", "Availing cap per month", "Cap per month"],
  ]),
  tab("15_loan_products", ["code"], "Loan products derived from the loan register (purpose, ceiling multiple, tenure).", undefined, [
    ["code", "t", "", "Natural code, e.g. LNP-PERSONAL-LOAN"], ["name", "t", "", "Purpose / product name"], ["ceiling_multiple", "n", "", "Eligibility ceiling as a multiple of basic"], ["max_tenure_months", "i", "", "Longest tenure seen in the register"],
  ]),
  tab("16_statutory_calendar", ["code"], "Statutory obligations calendar.", DS("28_Statutory_Calendar"), [
    ["code", "t", "Obligation ID", "Natural code, e.g. OB-2026-0912"], ["name", "t", "Obligation", "Obligation name"], ["authority", "t?", "Authority", "Authority"], ["entity", "t", "Entity", "Legal entity code"],
    ["state", "t?", "State", "State or Central"], ["period", "t?", "Period", "Period text"], ["due_date", "d?", "Due date", "ISO date (empty when not applicable)"], ["owner", "t?", "Owner", "Archetype code of the owner"],
    ["status", "t?", "Status", "Filed / Due ..."], ["evidence", "t?", "Evidence", "Evidence text"],
  ]),
  tab("17_statutory_forms", ["code"], "Statutory form instances.", DS("29_Statutory_Forms"), [
    ["code", "t", "Form instance", "Natural code, e.g. FRM-F-2026-0112"], ["form", "t", "Form", "Form name"], ["act", "t?", "Act / Rules", "Act or rules"], ["state", "t?", "State", "State code"],
    ["entity", "t", "Entity", "Legal entity code"], ["location", "t?", "Location", "Location code"], ["period", "t?", "Period", "Period text"], ["generated_on", "d?", "Generated on", "ISO date"],
    ["filed_on", "d?", "Filed on", "ISO date"], ["status", "t?", "Status", "Status text"],
  ]),
  tab("18_scenarios", ["id"], "Scenarios, acceptance tests and test cases the data must exercise.", undefined, [
    ["id", "t", "", "Natural id (P<point>-<n>, T-nn or case id)"], ["kind", "t", "", "scenario / acceptance / testcase"], ["point", "t?", "", "Demo point or requirement"],
    ["title", "t", "", "Requirement or test title"], ["records", "t?", "", "Records to open"], ["sheets", "t?", "", "Workbook sheets that carry the data"],
  ]),
  tab("19_volume_settings", ["key"], "Generator knobs for the volume phase.", undefined, [
    ["key", "t", "", "Setting key"], ["value", "t", "", "Setting value"], ["desc", "t", "", "What it controls"],
  ]),
  tab("20_demo_logins", ["email"], "Demo accounts per demo company, one per role. Passwords are never stored here: they come from N_DEFAULT_PASSWORD at load time.", undefined, [
    ["email", "t", "", "Sign-in e-mail (unique)"], ["display_name", "t", "", "Name shown for the account"], ["company", "t", "", "Company slug the account belongs to"],
    ["role_code", "t", "", "Role template code (roles table)"], ["role_name", "t", "", "Role display name"], ["default_console", "t", "", "Console (cockpit id) the account opens first"],
    ["what_to_test", "t", "", "What this account is for in a demo"], ["password_source", "t", "", "Where the password comes from (always N_DEFAULT_PASSWORD (.env.local))"],
    ["linked_employee", "t?", "", "Archetype code of the employee the account is linked to (optional)"],
    ["designation_hint", "t?", "", "Designation titles (|-separated) the linked employee should hold; empty = any"],
  ]),
  tab("21_loans", ["code"], "Loan register (scenario data).", DS("24_Loans"), [
    ["code", "t", "Loan / application ID", "Natural code, e.g. LN-2026-0041"], ["employee", "t", "Employee code", "Archetype code"], ["purpose", "t?", "Purpose", "Purpose"], ["principal", "n", "Principal (INR)", "Principal"],
    ["sanctioned_on", "d?", "Sanctioned on", "ISO date"], ["tenure_months", "i?", "Tenure (months)", "Tenure"], ["instalment", "n?", "Instalment (INR)", "EMI"], ["outstanding", "n?", "Outstanding (INR)", "Outstanding"],
    ["status", "t?", "Status", "Active / Applied ..."], ["ceiling_multiple", "n?", "Ceiling multiple", "Multiple of basic"],
  ]),
  tab("22_loan_guarantors", ["loan", "guarantor"], "Loan guarantors.", DS("25_Loan_Guarantors"), [
    ["loan", "t", "Loan ID", "Loan code"], ["guarantor", "t", "Guarantor code", "Archetype code"], ["mandatory", "y?", "Mandatory", "Y/N"], ["accepted_on", "d?", "Accepted on", "ISO date"], ["released_on", "d?", "Released on", "ISO date"],
  ]),
  tab("23_gate_passes", ["code"], "Gate passes.", DS("22_Gate_Pass"), [
    ["code", "t", "Gate pass ID", "Natural code"], ["employee", "t", "Employee code", "Archetype code"], ["date", "d", "Date", "ISO date"], ["from", "h?", "From", "HH:MM"], ["to", "h?", "To", "HH:MM"],
    ["minutes", "i", "Minutes", "Minutes out"], ["type", "t?", "Type", "Personal / Official"], ["reason", "t?", "Reason", "Reason"], ["status", "t?", "Status", "Approved ..."],
  ]),
  tab("24_overtime", ["code"], "Overtime register.", DS("23_Overtime_Register"), [
    ["code", "t", "OT record", "Natural code"], ["employee", "t", "Employee code", "Archetype code"], ["date", "d", "Date", "ISO date"], ["day_type", "t?", "Day type", "Working / Rest / Holiday"],
    ["minutes", "i", "OT minutes", "Overtime minutes"], ["multiplier", "t?", "Rate multiplier", "Pay multiplier, or text such as Comp-off instead"], ["approved_by", "t?", "Approved by", "Archetype code"], ["approved_on", "d?", "Approved on", "ISO date"],
  ]),
  tab("25_compoff", ["code"], "Comp-off credits.", DS("19_CompOff_Ledger"), [
    ["code", "t", "Credit ID", "Natural code"], ["employee", "t", "Employee code", "Archetype code"], ["earned_on", "d", "Earned on", "ISO date"], ["reason", "t?", "Reason", "Reason"],
    ["days", "n", "Days", "Days credited"], ["expires_on", "d?", "Expires on", "ISO date"], ["status", "t?", "Status", "Open / Consumed / Lapsed"], ["consumed_on", "d?", "Consumed on", "ISO date"],
  ]),
  tab("26_leave_requests", ["code"], "Leave requests (scenario data).", DS("18_Leave_Requests"), [
    ["code", "t", "Request ID", "Natural code"], ["employee", "t", "Employee code", "Archetype code"], ["leave_type", "t", "Leave type", "Leave type code"], ["from", "d", "From", "ISO date"], ["to", "d", "To", "ISO date"],
    ["days_applied", "n", "Days applied", "Days applied"], ["days_availed", "n?", "Days availed", "Days availed"], ["status", "t?", "Status", "Status text"],
  ]),
  tab("27_exit_clearance", ["employee", "item"], "Exit clearance checklist per leaver.", DS("27_Exit_Clearance"), [
    ["employee", "t", "Employee code", "Archetype code"], ["item", "t", "Checklist item", "Checklist item"], ["resigned_on", "d?", "Resigned on", "ISO date"], ["last_working_day", "d?", "Last working day", "ISO date"],
    ["owner", "t?", "Owner", "Archetype code"], ["blocking", "y?", "Blocking", "Y/N"], ["status", "t?", "Status", "Cleared / Pending"], ["cleared_on", "d?", "Cleared on", "ISO date"],
  ]),
  tab("28_regularisations", ["code"], "Attendance regularisation requests.", DS("50_Attendance_Regularisation"), [
    ["code", "t", "Request", "Natural code"], ["employee", "t", "Employee code", "Archetype code"], ["date", "d", "Attendance date", "ISO date"], ["original", "t?", "Original status", "Absent ..."],
    ["requested", "t?", "Requested status", "Half day ..."], ["reason", "t?", "Reason", "Reason"], ["status", "t?", "Approval status", "Approval state"],
  ]),
  tab("29_punch_events", ["event"], "Raw punch events (workbook employees only); the attendance engine computes the days from these.", DS("20_Punch_Events"), [
    ["event", "t", "Event ID", "Natural id, e.g. PE-00001"], ["employee", "t", "Employee code", "Archetype code"], ["date", "d", "Attendance date", "Date the shift started"], ["segment", "i", "Segment", "Session number"],
    ["direction", "t", "Direction", "IN / OUT"], ["time", "h", "Time", "Clock time HH:MM"], ["punch_date", "d", "Calendar date of punch", "Calendar date of the punch"], ["source", "t?", "Source", "Biometric ..."],
    ["device", "t?", "Device", "Device id"], ["note", "t?", "Note", "Note"],
  ]),
  tab("30_expected_attendance", ["record"], "Expected attendance result per employee and day (the reconciliation target).", DS("21_Expected_Attendance"), [
    ["record", "t", "Record", "Natural id, e.g. AD-00001"], ["employee", "t", "Employee code", "Archetype code"], ["date", "d", "Date", "ISO date"], ["shift_assigned", "t", "Shift assigned", "Shift code"],
    ["shift_applied", "t", "Shift applied", "Shift code after auto detection"], ["shift_hours", "i", "Shift hours", "Shift length in hours"], ["shift_minutes", "i", "Shift minutes", "Shift length in minutes"],
    ["day_type", "t", "Day type", "Working / Weekly Off / Holiday / On Leave"], ["ot_eligibility", "t?", "OT eligibility", "All / None / RestDayHolidayOnly"], ["first_in", "h?", "First in", "HH:MM"], ["last_out", "h?", "Last out", "HH:MM"], ["gross_minutes", "i", "Gross minutes", "First in to last out"],
    ["break_minutes", "i?", "Break minutes (recorded, paid)", "Recorded paid break"], ["gate_pass_minutes", "i?", "Gate pass minutes (deducted)", "Gate-pass gap"], ["gate_pass_credit", "i?", "Gate pass credit (approved)", "Approved credit"],
    ["late_by", "i?", "Late by (min)", "Minutes after the shift start"], ["late_instance", "i?", "Late instance no", "Counter in the month"], ["late_beyond", "y?", "Late beyond allowance", "Y/N"], ["long_night_relief", "y?", "Long-night relief", "Y/N"],
    ["note", "t?", "Note", "Note"], ["net_minutes", "i", "Net minutes", "Net minutes"], ["overtime_minutes", "i", "Overtime minutes", "Overtime minutes"], ["expected_status", "t", "Expected status", "Present / Half Day / Absent / Weekly Off ..."],
  ]),
  tab("31_leave_ledger", ["ledger"], "Leave ledger movements (credit, debit, reversal, lapse, encashment).", DS("17_Leave_Ledger"), [
    ["ledger", "t", "Ledger ID", "Natural id, e.g. LL-0001"], ["employee", "t", "Employee code", "Archetype code"], ["leave_type", "t", "Leave type", "Leave type code"], ["transaction", "t", "Transaction", "Credit / Debit / Reversal ..."],
    ["days", "n", "Days", "Days moved"], ["effective", "d", "Effective date", "ISO date"], ["expires", "d?", "Expires on", "ISO date"], ["narration", "t?", "Narration", "Narration"], ["reference", "t?", "Source reference", "Policy / request reference"],
  ]),
  tab("32_shift_roster", ["roster"], "Shift roster assignments.", DS("52_Shift_Roster"), [
    ["roster", "t", "Roster", "Natural id"], ["employee", "t", "Employee code", "Archetype code"], ["from", "d", "From date", "ISO date"], ["to", "d", "To date", "ISO date"], ["shift", "t", "Rostered shift", "Shift code"],
    ["pattern", "t?", "Rotation pattern", "Pattern text"], ["published_on", "d?", "Published on", "ISO date"], ["published_by", "t?", "Published by", "Archetype code"], ["overridden", "y?", "Overridden by detection", "Y/N"],
  ]),
  tab("33_attendance_exceptions", ["exception"], "Attendance exceptions.", DS("51_Attendance_Exceptions"), [
    ["exception", "t", "Exception", "Natural id"], ["employee", "t", "Employee code", "Archetype code"], ["date", "d", "Attendance date", "ISO date"], ["type", "t", "Exception type", "Exception type"], ["detail", "t?", "Detail", "Detail"],
    ["detected_on", "d?", "Detected on", "ISO date"], ["severity", "t?", "Severity", "Severity"], ["resolution", "t?", "Resolution path", "Resolution"], ["resolved_on", "d?", "Resolved on", "ISO date"], ["status", "t?", "Status", "Open / Closed"],
  ]),
  tab("34_vendors", ["code"], "Contractor vendors, loaded into the company that owns the site they serve.", DS("45_Vendors_Contractors"), [
    ["code", "t", "Vendor code", "Natural code, e.g. VN-03"], ["name", "t", "Vendor name", "Vendor name"], ["engagement", "t?", "Engagement type", "Engagement"], ["site", "t", "Sites served", "Location code"],
    ["contract_from", "d?", "Contract from", "ISO date"], ["contract_to", "d?", "Contract to", "ISO date"], ["clra", "t?", "CLRA licence", "Licence"], ["pf_code", "t?", "PF code", "PF code"], ["esi_code", "t?", "ESI code", "ESI code"],
    ["workers", "i?", "Workers deployed", "Workers"], ["classes", "t?", "Worker classes", "Worker classes"],
  ]),
  tab("35_contractor_invoices", ["invoice"], "Contractor invoices reconciled against attendance.", DS("46_Contractor_Invoices"), [
    ["invoice", "t", "Invoice", "Natural id"], ["vendor", "t", "Vendor", "Vendor code"], ["period", "t?", "Period", "Period text"], ["site", "t?", "Site", "Location code"],
    ["days_claimed", "i?", "Worker days claimed", "Days claimed"], ["days_attendance", "i?", "Worker days from attendance", "Days in attendance"], ["rate", "n?", "Rate per day", "Rate (INR)"],
    ["claimed", "n?", "Claimed amount (INR)", "Claimed"], ["passed", "n?", "Passed amount (INR)", "Passed"], ["status", "t?", "Status", "Status"], ["note", "t?", "Reconciliation note", "Note"],
  ]),
];

export const TAB_BY_NAME: ReadonlyMap<string, Tab> = new Map(TABS.map((t) => [t.name, t]));

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]?\d|2[0-3]):[0-5]\d$/;

/** Zod schema of one tab row (values already normalised to strings / numbers / null by the reader). */
export function rowSchema(t: Tab) {
  const shape: Record<string, ZodTypeAny> = {};
  for (const c of t.cols) {
    let s: ZodTypeAny;
    switch (c.type) {
      case "i": s = z.number().int(); break;
      case "n": s = z.number(); break;
      case "d": s = z.string().regex(ISO_DATE, "must be an ISO date (YYYY-MM-DD)"); break;
      case "h": s = z.string().regex(CLOCK, "must be a clock time (HH:MM)"); break;
      case "y": s = z.enum(["Y", "N"]); break;
      default: s = z.string().min(1);
    }
    shape[c.name] = c.optional ? s.nullable() : s;
  }
  return z.object(shape).strict();
}

export type Row = Record<string, string | number | null>;
