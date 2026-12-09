/**
 * Classification of every public table for platform setup and the master-data catalog
 * (docs/architecture/lld/NEW_MASTER-DATA-CATALOG.md). Pure: no database access.
 *
 *   global_reference   platform-wide reference data, no tenant_id (countries, currencies, statutory packs, UI catalogs)
 *   platform_identity  auth / identity rows owned by the auth library or the platform (no tenant_id)
 *   tenant_master      per-tenant master data the screens need before any transaction (org, grades, leave types…)
 *   tenant_config      per-tenant policy / rule / template configuration
 *   system_runtime     written only by the running system (outbox, audit, idempotency, logs); never seeded
 *   transactional      day-to-day records (employees, leave requests, payroll runs…); filled by the demo seeders
 */
export type TableClass = "global_reference" | "platform_identity" | "tenant_master" | "tenant_config" | "system_runtime" | "transactional";

export const TABLE_CLASSES: readonly TableClass[] = ["global_reference", "platform_identity", "tenant_master", "tenant_config", "system_runtime", "transactional"];

const GLOBAL_REFERENCE = new Set([
  "countries", "currencies", "jurisdictions", "payroll_country_configuration", "payroll_jurisdictions", "permissions",
  "rule_pack_versions", "statutory_rule_packs", "statutory_forms", "system_enums", "configuration_definitions",
  "system_configuration_values", "ui_locales", "ui_messages", "ui_namespaces", "ui_translations", "agent_tools", "integration_catalog",
]);

const PLATFORM_IDENTITY = new Set(["account", "session", "user", "verification", "auth_security_events", "tenants"]);

const TENANT_MASTER = new Set([
  "legal_entities", "establishments", "business_units", "departments", "locations", "location_master", "cost_centers", "teams",
  "grades", "job_families", "job_profiles", "job_descriptions", "positions", "position_relationships", "worker_categories",
  "shifts", "shift_master", "work_schedules", "holiday_calendars", "holidays", "leave_types", "document_types",
  "pay_components", "payroll_component_definitions", "pay_groups", "pay_periods", "salary_structures", "salary_structure_components",
  "compensation_bands", "gl_accounts", "gl_mappings", "skills", "skill_aliases", "skill_ontologies", "skill_ontology_nodes",
  "skill_ontology_versions", "skill_relationships", "asset_catalog", "loan_products", "benefit_plans", "benefit_options",
  "courses", "course_versions", "learning_paths", "learning_path_items", "biometric_devices", "attendance_sources",
  "exchange_rate_snapshots", "market_benchmarks", "role_skill_requirements", "job_skill_requirements",
]);

const TENANT_CONFIG = new Set([
  "tenant_settings", "tenant_configuration_values", "tenant_domains", "accrual_rules", "rule_pack_assignments",
  "statutory_registrations", "custom_field_definitions", "model_configs", "prompt_versions", "agent_principals",
  "agent_policy_versions", "agent_policy_rules", "knowledge_sources", "metric_definitions", "api_clients", "webhook_endpoints",
  "webhook_subscriptions", "integration_connections", "recognition_programs", "enrollment_windows", "scorecards",
  "induction_programs", "ai_workflow_definitions", "vp_rule_sets", "capability_index_versions", "candidate_match_rubric_versions",
  "roles", "role_permissions", "membership_roles", "memberships", "invitations", "member_preferences", "notification_preferences",
  "resource_grants", "delegation_windows", "vp_location_grants", "scheduled_tasks",
]);

const SYSTEM_RUNTIME = new Set([
  "idempotency_keys", "transactional_outbox", "audit_events", "audit_event_changes", "webhook_deliveries", "inbound_events",
  "ai_graph_checkpoints", "ai_graph_checkpoint_blobs", "ai_graph_checkpoint_writes", "retrieval_logs", "tool_invocations",
  "task_attempts", "access_events", "alert_scan_state", "document_access_log", "export_jobs", "file_imports", "import_rows",
  "notification_deliveries", "hrms_dossier_receipts", "hrms_command_requests", "hrms_operation_events", "dash_snapshot", "dash_dirty",
  "agent_action_outcomes", "agent_action_reversals", "agent_action_simulations", "agent_actions", "integration_secrets", "api_keys",
  "external_id_mappings", "vp_attendance_results",
]);

const CONFIG_PATTERN = /(_policies|_policy_assignments|_rules|_templates|_definitions|_workflow_versions)$/;

/** Class of one table. `hasTenant` is whether the table has a tenant_id column. */
export function classifyTable(name: string, hasTenant: boolean): TableClass {
  if (GLOBAL_REFERENCE.has(name)) return "global_reference";
  if (PLATFORM_IDENTITY.has(name)) return "platform_identity";
  if (SYSTEM_RUNTIME.has(name)) return "system_runtime";
  if (TENANT_MASTER.has(name)) return "tenant_master";
  if (TENANT_CONFIG.has(name) || CONFIG_PATTERN.test(name) || /^workflow_(definitions|versions|steps|transitions)$/.test(name)) return "tenant_config";
  if (!hasTenant) return name.startsWith("platform_") ? "platform_identity" : "global_reference";
  return "transactional";
}

/** Why a table may legitimately stay empty after setup; `null` means the setup is expected to fill it. */
export type EmptyReason =
  | "runtime_only" | "secret_material" | "access_grant" | "awaits_user_action" | "no_handler_registry" | "no_source_rows";

const EMPTY_REASON: Readonly<Record<string, EmptyReason>> = {
  api_keys: "secret_material",
  integration_secrets: "secret_material",
  verification: "runtime_only",
  resource_grants: "access_grant",
  delegation_windows: "access_grant",
  vp_location_grants: "access_grant",
  agent_tools: "no_handler_registry",
  agent_actions: "no_handler_registry",
  agent_action_outcomes: "no_handler_registry",
  agent_action_reversals: "no_handler_registry",
  agent_action_simulations: "no_handler_registry",
  agent_policy_rules: "no_handler_registry",
  file_imports: "awaits_user_action",
  import_rows: "awaits_user_action",
  export_jobs: "awaits_user_action",
  document_access_log: "awaits_user_action",
  vp_attendance_results: "no_source_rows",
};

export const EMPTY_REASON_TEXT: Readonly<Record<EmptyReason, string>> = {
  runtime_only: "written only by the running system (outbox, audit, idempotency, auth flows); seeding would fake history",
  secret_material: "holds credentials or key hashes; never generated by a seeder",
  access_grant: "grants real permissions to members; must be created deliberately by an administrator",
  awaits_user_action: "created when a user uploads, exports or opens a document",
  no_handler_registry: "needs the assistant tool registry (handlers) before rows are meaningful",
  no_source_rows: "derived by the attendance rule engine from punches; run the engine instead of inserting results",
};

/** Reason for an empty table, or null when a seeder is expected to fill it. */
export function emptyReason(name: string, cls: TableClass): EmptyReason | null {
  const explicit = EMPTY_REASON[name];
  if (explicit) return explicit;
  return cls === "system_runtime" ? "runtime_only" : null;
}

export type TableCoverage = { table: string; hasTenant: boolean; total: number; emptyTenants: string[] };

/** Tables a tenant seeder should fill: tenant-scoped, seedable class, empty for at least one tenant. */
export function fillTargets(coverage: readonly TableCoverage[]): TableCoverage[] {
  return coverage.filter((row) => {
    if (!row.hasTenant || row.emptyTenants.length === 0) return false;
    const cls = classifyTable(row.table, true);
    return emptyReason(row.table, cls) === null;
  });
}
