/** Foreign-key graph helpers for ordered deletes. The edges come from pg_constraint (see catalog.ts). */
export type ForeignKey = {
  name: string;
  child: string;
  parent: string;
  childColumns: string[];
  parentColumns: string[];
  /** True when every child column is nullable, so the reference can be cleared instead of the row deleted. */
  nullable: boolean;
  /** pg_constraint.confdeltype: a no action, r restrict, c cascade, n set null, d set default. */
  onDelete: string;
};

/**
 * Master data kept by a transactional clean. Everything else that is tenant-scoped is transactional, except
 * `employees` (sign-in personas are kept) and `people` (orphans are removed after employees).
 */
export const MASTER_TABLES: ReadonlySet<string> = new Set([
  "tenants", "tenant_settings", "tenant_features", "tenant_domains", "tenant_configuration_values", "legal_entities", "business_units",
  "departments", "locations", "establishments", "grades", "job_profiles", "job_families", "job_descriptions", "positions", "position_relationships",
  "cost_centers", "teams", "worker_categories", "work_schedules", "shifts", "shift_master", "location_master", "attendance_policies", "attendance_sources",
  "overtime_policies", "gate_pass_policies", "biometric_devices", "leave_types", "leave_policies", "accrual_rules", "holiday_calendars", "holidays",
  "pay_components", "pay_groups", "pay_periods", "salary_structures", "salary_structure_components", "payroll_component_definitions",
  "payroll_profile_components", "compensation_bands", "market_benchmarks", "exchange_rate_snapshots", "gl_accounts", "gl_mappings",
  "document_types", "document_access_policies", "letter_templates", "notification_templates", "retention_policies", "rule_pack_assignments",
  "statutory_registrations", "roles", "role_permissions", "permissions", "memberships", "membership_roles", "member_preferences", "invitations",
  "resource_grants", "delegation_windows", "access_events", "audit_events", "audit_event_changes", "alert_rules", "employee_flag_rules",
  "workflow_definitions", "workflow_versions", "workflow_steps", "workflow_transitions", "review_templates", "onboarding_templates",
  "induction_programs", "loan_products", "benefit_plans", "benefit_options", "enrollment_windows", "courses", "course_versions", "learning_paths",
  "learning_path_items", "certifications", "skills", "skill_aliases", "skill_relationships", "skill_ontologies", "skill_ontology_nodes",
  "skill_ontology_versions", "job_skill_requirements", "role_skill_requirements", "recognition_programs", "asset_catalog", "custom_field_definitions",
  "metric_definitions", "model_configs", "prompt_versions", "agent_policy_rules", "agent_policy_versions", "agent_principals", "ai_workflow_definitions",
  "api_clients", "api_keys", "integration_connections", "integration_secrets", "webhook_endpoints", "webhook_subscriptions", "knowledge_sources",
  "knowledge_documents", "knowledge_chunks", "assistant_knowledge", "feed_audiences", "scheduled_tasks", "vp_rule_sets", "vp_location_grants",
  "interview_plans", "survey_questions", "surveys", "goal_cycles", "review_cycles", "compensation_cycles", "candidate_match_rubric_versions",
  "capability_index_versions", "external_id_mappings",
]);

/** Tables never touched by any clean (identity, sessions and global reference). */
export const NEVER_DELETE: ReadonlySet<string> = new Set(["tenants", "user", "account", "session", "verification", "audit_events", "audit_event_changes"]);

/**
 * Delete order, children before parents (Kahn's algorithm on the FK graph restricted to `tables`; self references
 * are ignored and must be cleared first; any remaining cycle members are appended alphabetically).
 */
export function deleteOrder(tables: readonly string[], fks: readonly ForeignKey[]): string[] {
  const set = new Set(tables);
  const children = new Map<string, Set<string>>();
  const pendingChildren = new Map<string, number>();
  for (const table of set) { children.set(table, new Set()); pendingChildren.set(table, 0); }
  for (const fk of fks) {
    if (fk.child === fk.parent || !set.has(fk.child) || !set.has(fk.parent)) continue;
    const list = children.get(fk.parent)!;
    if (list.has(fk.child)) continue;
    list.add(fk.child);
    pendingChildren.set(fk.parent, pendingChildren.get(fk.parent)! + 1);
  }
  const parentsOf = new Map<string, Set<string>>();
  for (const [parent, kids] of children) for (const kid of kids) {
    if (!parentsOf.has(kid)) parentsOf.set(kid, new Set());
    parentsOf.get(kid)!.add(parent);
  }
  const ready = [...set].filter((t) => pendingChildren.get(t) === 0).sort();
  const order: string[] = [];
  const done = new Set<string>();
  while (ready.length) {
    const table = ready.shift()!;
    order.push(table); done.add(table);
    const freed: string[] = [];
    for (const parent of parentsOf.get(table) ?? []) {
      const n = pendingChildren.get(parent)! - 1;
      pendingChildren.set(parent, n);
      if (n === 0) freed.push(parent);
    }
    ready.push(...freed.sort());
    ready.sort();
  }
  return [...order, ...[...set].filter((t) => !done.has(t)).sort()];
}

export type TableClass = "master" | "transactional" | "employees" | "people" | "never";

export function classify(table: string): TableClass {
  if (NEVER_DELETE.has(table)) return "never";
  if (table === "employees") return "employees";
  if (table === "people") return "people";
  return MASTER_TABLES.has(table) ? "master" : "transactional";
}
