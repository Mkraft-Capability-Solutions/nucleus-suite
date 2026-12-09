/**
 * Capability groups for the "what can you do?" answer. The answer is generated from the tool list actually
 * registered for the caller (declarationsFor(permissions)), so it can never promise a tool that does not exist or
 * that this person may not use. Each group has one locale key (`assistant.volt_cap_<group>`).
 */

export const CAPABILITY_GROUPS = [
  "analytics",
  "directory",
  "mobility",
  "records",
  "ledgers",
  "knowledge",
  "navigate",
  "actions",
  "action_apply_leave",
  "action_record_attendance_punches",
  "action_request_attendance_correction",
  "action_raise_travel_request",
] as const;
export type CapabilityGroup = (typeof CAPABILITY_GROUPS)[number];

/** Tool name → the capability group it contributes to. Every registered tool must be listed (enforced by a test). */
export const TOOL_CAPABILITY: Readonly<Record<string, CapabilityGroup>> = {
  workforce_analysis: "analytics",
  attendance_analysis: "analytics",
  leave_analysis: "analytics",
  payroll_analysis: "analytics",
  capability_analysis: "analytics",
  focus_areas: "analytics",
  find_employee: "directory",
  list_employees: "directory",
  employee_lookup: "directory",
  expiring_visas: "mobility",
  expatriate_summary: "mobility",
  visa_list: "mobility",
  passport_holders: "mobility",
  movement_history: "records",
  document_status: "records",
  leave_history: "ledgers",
  loan_ledger: "ledgers",
  payslip_list: "ledgers",
  search_knowledge: "knowledge",
  custom_report: "analytics",
  report_options: "analytics",
  query_module_records: "records",
  open_screen: "navigate",
  fill_form: "navigate",
  navigate_to_page: "navigate",
  execute_hrms_action: "actions",
  apply_leave: "action_apply_leave",
  record_attendance_punches: "action_record_attendance_punches",
  request_attendance_correction: "action_request_attendance_correction",
  raise_travel_request: "action_raise_travel_request",
};

/** The capability groups the given tools cover, in the fixed display order, without duplicates. */
export function capabilityGroupsFor(toolNames: readonly string[]): CapabilityGroup[] {
  const present = new Set(toolNames.map((name) => TOOL_CAPABILITY[name]).filter((group): group is CapabilityGroup => Boolean(group)));
  return CAPABILITY_GROUPS.filter((group) => present.has(group));
}

/** Tools that have no capability group (should be empty; a test fails when a new tool is registered without one). */
export function ungroupedTools(toolNames: readonly string[]): string[] {
  return toolNames.filter((name) => !TOOL_CAPABILITY[name]);
}
