import "server-only";

import registry from "@/config/ui/lib.operational-module-registry.json";
import { OPERATIONAL_MODULES, type OperationalModuleConfig } from "@/server/ops/modules-service";
import { HttpError } from "@/server/platform/http";

/**
 * Where an operational module (registry screen) keeps its records, and which permissions guard it.
 * Table modules use a generic tenant table (id, tenant_id, employee_id, status, attributes, timestamps);
 * service modules are event-sourced in audit_events through src/server/ops/modules-service.
 * A module with neither has no storage: callers get 404 instead of a fabricated record.
 */

/** Explicit allow-list: moduleId -> SQL table name. Never derive an identifier from user input. */
export const MODULE_TABLES: Readonly<Record<string, string>> = {
  document_vault: "document_vault",
  probation_confirmation: "probation_confirmation",
  resignation_exit: "resignation_exit",
  attendance_detail: "attendance_detail",
  shift_master: "shift_master",
  location_master: "location_master",
  roster_schedule: "roster_schedule",
  leave_policy_admin: "leave_policy_admin",
  compensatory_off: "compensatory_off",
  leave_encashment: "leave_encashment",
  tax_declarations: "tax_declarations",
  bank_disbursement: "bank_disbursement",
  gl_mapping: "gl_mapping",
  reconciliation: "reconciliation_table",
  reimbursement_claim: "reimbursement_claim",
  salary_advance: "salary_advance",
  clearance_board: "clearance_board",
  rule_pack_manager: "rule_pack_manager",
  golden_case_library: "golden_case_library",
  contractor_invoice: "contractor_invoice",
  statutory_register: "statutory_register",
  requisitions: "job_requisitions",
  performance_reviews: "performance_reviews",
  contractor_workforce: "contractor_workforce",
  assistant_helpdesk: "helpdesk_tickets",
  helpdesk_ticket: "helpdesk_tickets",
};

/**
 * Registers whose records live in a domain table owned by another module. They are listed read-only
 * from that table (single source of truth, no copies); records are created in the owning screen.
 * Explicit allow-list: moduleId -> [table, read permission].
 */
export const DOMAIN_TABLES: Readonly<Record<string, readonly [string, string]>> = {
  legal_entity: ["legal_entities", "employee.read"],
  access_scope: ["resource_grants", "employee.read"],
  person_record: ["people", "employee.read"],
  assignment_admin: ["employee_assignments", "employee.read"],
  position_register: ["positions", "employee.read"],
  sanctioned_strength: ["manpower_plan_lines", "employee.read"],
  recompute_monitor: ["scheduled_tasks", "employee.read"],
  team_history: ["employee_job_history", "employee.read"],
  // Formerly audit-event stores: their records live in these domain tables, which the event store never read (the
  // registers showed "no records" while the tables held data). Served read-only from the real rows.
  overtime_register: ["overtime_entries", "attendance.read"],
  attendance_exceptions: ["attendance_exceptions", "attendance.read"],
  asset_register: ["asset_assignments", "employee.read"],
  letters_register: ["generated_letters", "employee.read"],
  check_in_out: ["attendance_punches", "attendance.read"],
  my_attendance: ["attendance_days", "attendance.read"],
  full_and_final: ["full_final_settlements", "payroll.read"],
  pay_component_master: ["pay_components", "payroll.read"],
  candidate_application: ["applications", "employee.read"],
  offer_management: ["offers", "employee.read"],
  sync_monitor: ["integration_connections", "employee.read"],
  integration_config: ["integration_connections", "employee.read"],
  approval_inbox: ["approvals", "employee.read"],
  joining_chain: ["onboarding_instances", "employee.read"],
  recognition_register: ["recognition_events", "employee.read"],
  loans_advances: ["loans", "payroll.read"],
  referrals: ["referrals", "employee.read"],
  contractor_reconciliation: ["reconciliation_items", "payroll.read"],
  agent_ledger: ["agent_actions", "employee.read"],
  operational_reports: ["export_jobs", "employee.read"],
  gate_passes: ["gate_passes", "attendance.read"],
  leave_requests: ["leave_requests", "leave.read"],
  leave_ledger: ["leave_ledger_entries", "leave.read"],
  payroll_runs: ["payroll_runs", "payroll.read"],
  pre_payroll_audit: ["payroll_anomalies", "payroll.read"],
  salary_simulator: ["wage_base_simulations", "payroll.read"],
  payslips: ["payslips", "payroll.read"],
  employee_home: ["announcements", "employee.read"],
  announcement_management: ["announcements", "employee.read"],
  obligation_calendar: ["compliance_calendar_items", "compliance.filing.read"],
  policy_acknowledgements: ["lifecycle_events", "employee.read"],
  document_vault: ["documents", "employee.read"],
  attendance_detail: ["attendance_days", "attendance.read"],
  leave_policy_admin: ["leave_policies", "leave.read"],
  tax_declarations: ["tax_profiles", "payroll.read"],
  bank_disbursement: ["disbursement_batches", "payroll.read"],
  gl_mapping: ["gl_mappings", "payroll.read"],
  reconciliation: ["reconciliation_items", "payroll.read"],
  clearance_board: ["clearance_items", "employee.read"],
  compensatory_off: ["comp_off_grants", "leave.read"],
  leave_encashment: ["leave_encashments", "leave.read"],
  probation_confirmation: ["lifecycle_events", "employee.read"],
  resignation_exit: ["offboarding_cases", "employee.read"],
  reimbursement_claim: ["benefit_claims", "payroll.read"],
  salary_advance: ["salary_advances", "payroll.read"],
  contractor_invoice: ["contractor_invoices", "payroll.read"],
  rule_pack_manager: ["rule_pack_assignments", "payroll.read"],
  golden_case_library: ["aggregate_results", "payroll.read"],
  // Domain tables without the generic register columns (employee_id / status): listed read-only.
  learning_paths: ["learning_paths", "employee.read"],
  project_workforce: ["project_workforce", "employee.read"],
};

/** Read permission per table module when modules-service has no entry for it. */
const TABLE_READ_PERMISSION: Readonly<Record<string, string>> = {
  attendance_detail: "attendance.read",
  shift_master: "attendance.read",
  roster_schedule: "attendance.read",
  compensatory_off: "leave.read",
  leave_encashment: "leave.read",
  leave_policy_admin: "leave.read",
  tax_declarations: "payroll.read",
  bank_disbursement: "payroll.read",
  gl_mapping: "payroll.read",
  reconciliation: "payroll.read",
  reimbursement_claim: "payroll.read",
  salary_advance: "payroll.read",
  rule_pack_manager: "payroll.read",
  golden_case_library: "payroll.read",
  contractor_invoice: "payroll.read",
};

/** Write permission that pairs with each read permission (all are seeded in db/migrations). */
const WRITE_FOR_READ: Readonly<Record<string, string>> = {
  "employee.read": "employee.write",
  "attendance.read": "attendance.write",
  "leave.read": "leave.maintain",
  "payroll.read": "payroll.run",
  "compliance.read": "compliance.filing",
};

export type ModuleStore =
  | { kind: "table"; moduleId: string; table: string; read: string; write: string; service: OperationalModuleConfig | null }
  | { kind: "service"; moduleId: string; read: string; write: string; service: OperationalModuleConfig }
  | { kind: "domain"; moduleId: string; table: string; read: string; write: string; service: null };

type RegistryModule = { id: string; states?: string[] };

export function moduleStates(moduleId: string): string[] {
  const found = (registry.modules as RegistryModule[]).find((item) => item.id === moduleId);
  return Array.isArray(found?.states) ? found.states : [];
}

export function resolveModuleStore(moduleId: string): ModuleStore {
  const domain = Object.hasOwn(DOMAIN_TABLES, moduleId) ? DOMAIN_TABLES[moduleId] : null;
  if (domain) return { kind: "domain", moduleId, table: domain[0], read: domain[1], write: WRITE_FOR_READ[domain[1]] ?? "employee.write", service: null };
  const service = Object.hasOwn(OPERATIONAL_MODULES, moduleId) ? OPERATIONAL_MODULES[moduleId] : null;
  const table = Object.hasOwn(MODULE_TABLES, moduleId) ? MODULE_TABLES[moduleId] : null;
  const read = service?.permission || (table ? TABLE_READ_PERMISSION[moduleId] : undefined) || "employee.read";
  const write = WRITE_FOR_READ[read] ?? "employee.write";
  if (table) return { kind: "table", moduleId, table, read, write, service };
  if (service) return { kind: "service", moduleId, read, write, service };
  throw new HttpError({ status: 404, code: "MODULE_NOT_FOUND", message: `No record store is configured for module '${moduleId}'.` });
}

/** Postgres undefined_table: the generic table was never provisioned in this database. */
export function isUndefinedTable(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "42P01";
}
