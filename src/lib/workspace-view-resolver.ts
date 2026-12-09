/**
 * Resolves a side-menu / sub-menu selection (navigation-catalog item id) to the workspace view tab that renders it.
 *
 * Order of precedence:
 *  1. An explicit catalog route (`targetTab` that differs from the item id and names a registered rich view) — the
 *     catalog is the canonical owner of where an item goes (e.g. `platform_workflows` → the onboarding studio).
 *  2. Explicit family ids (attendance, leave, payroll, … sub ids one rich view switches on).
 *  3. A registered operational module screen with that id (beats a loose prefix match).
 *  4. Family prefix rules (`leave*`, `payroll*`, `platform*`, …).
 *  5. The catalog `targetTab` as written, else the id itself.
 *
 * Prefix rules used to run before the catalog route, so every `platform_*` item fell into Settings.
 */

/** Tabs rendered by MainWorkspace with a dedicated view component. */
export const WORKSPACE_VIEW_TABS = [
  "dashboard", "documents", "people_core", "payroll", "recruitment", "talent", "onboarding", "performance",
  "attendance", "leaves", "analytics", "operational_reports", "reports", "learning", "compensation", "experience",
  "integrations", "compliance", "helpdesk", "contract_workforce", "org_chart", "projects", "team", "settings",
  "access_control", "workflow_inbox", "demo_data", "platform_companies", "platform_company_users", "platform_master_data", "nucleus_ai", "nucleus-ai",
] as const;

const VIEW_TABS = new Set<string>(WORKSPACE_VIEW_TABS);

export type NavItemRef = { id: string; targetTab?: string; href?: string; platformAdminOnly?: boolean };

export type NavTarget = { kind: "route"; href: string } | { kind: "tab"; tab: string };

export type ResolveContext = {
  /** Catalog item for the id, when the id comes from the navigation catalog. */
  item?: NavItemRef;
  /** True when an operational module screen is registered for the id. */
  isOperationalModule: (id: string) => boolean;
};

const FAMILY_RULES: Array<{ tab: string; ids: string[]; prefixes: string[] }> = [
  {
    tab: "attendance",
    ids: ["attendance", "core_attendance", "check_in_out", "my_attendance", "attendance_detail", "gate_passes", "gate_pass",
      "overtime_register", "attendance_exceptions", "recompute_monitor", "team_history", "ops_rosters", "ops_field",
      "monthly_ledger", "time_office_ledger", "worker_categories"],
    prefixes: ["attendance"],
  },
  {
    tab: "leaves",
    ids: ["leaves", "core_leaves", "leave_requests", "leave_ledger", "leave_policy_admin", "early_return_recredit",
      "policy_matrix", "comp_off_clock"],
    prefixes: ["leave"],
  },
  {
    tab: "payroll",
    ids: ["payroll", "payroll_global", "payroll_claims", "payroll_ewa", "payroll_accounting", "payroll_fnf", "payroll_runs",
      "pre_payroll_audit", "salary_simulator", "payslips", "gl_mapping", "loans_advances", "loans", "full_and_final", "fnf",
      "fnf_settlement", "reimbursements", "offcycle", "scoping"],
    prefixes: ["payroll"],
  },
  {
    tab: "people_core",
    ids: ["people_core", "core_people", "person_record", "assignment_admin", "legal_entity", "entities", "location_master",
      "locations", "directory", "star_employees", "people_classification"],
    prefixes: ["people"],
  },
  {
    tab: "onboarding",
    ids: ["onboarding", "core_onboarding", "joining_chain", "clearance_board", "asset_register", "letters_register",
      "lifecycle"],
    prefixes: ["onboarding"],
  },
  { tab: "team", ids: ["team", "teams", "core_org", "positions", "org_chart", "orgchart"], prefixes: [] },
  { tab: "recruitment", ids: ["talent_ats", "talent_mobility"], prefixes: ["recruitment"] },
  { tab: "performance", ids: ["talent_performance", "talent_succession"], prefixes: ["performance"] },
  { tab: "learning", ids: ["talent_learning"], prefixes: ["learning"] },
  { tab: "experience", ids: ["talent_skills", "talent_recognition"], prefixes: ["experience"] },
  { tab: "compliance", ids: ["core_compliance", "payroll_tax"], prefixes: ["compliance"] },
  { tab: "helpdesk", ids: ["core_operations"], prefixes: ["helpdesk"] },
  { tab: "contract_workforce", ids: ["core_workforce", "ops_contract"], prefixes: ["contract"] },
  { tab: "access_control", ids: ["platform_access_control", "access_control", "access_scope", "platform_roles"], prefixes: [] },
  { tab: "integrations", ids: ["platform_integrations"], prefixes: ["integration"] },
  // Platform console screens render inside the shell; each id is its own view tab.
  { tab: "platform_companies", ids: ["platform_companies"], prefixes: [] },
  { tab: "platform_company_users", ids: ["platform_company_users"], prefixes: [] },
  { tab: "platform_master_data", ids: ["platform_master_data"], prefixes: [] },
  { tab: "settings", ids: [], prefixes: ["platform", "setting"] },
];

export function isWorkspaceViewTab(tab: string): boolean {
  return VIEW_TABS.has(tab);
}

export function resolveWorkspaceTab(subFeatureId: string, ctx: ResolveContext): string {
  const { item } = ctx;
  if (item?.targetTab && item.targetTab !== item.id && VIEW_TABS.has(item.targetTab)) return item.targetTab;

  for (const rule of FAMILY_RULES) if (rule.ids.includes(subFeatureId)) return rule.tab;
  // A dedicated operational screen beats a loose prefix match (e.g. `leave_encashment`, `helpdesk_ticket`).
  if (ctx.isOperationalModule(subFeatureId)) return subFeatureId;
  for (const rule of FAMILY_RULES) if (rule.prefixes.some((prefix) => subFeatureId.startsWith(prefix))) return rule.tab;
  if (item?.targetTab) return item.targetTab;
  return subFeatureId;
}

/** True when MainWorkspace can render the tab (rich view or registered operational module). */
export function isRenderableTab(tab: string, isOperationalModule: (id: string) => boolean): boolean {
  return VIEW_TABS.has(tab) || isOperationalModule(tab);
}

/** Items with an `href` open a standalone route; every other item (including the platform console) opens a workspace tab. */
export function resolveNavigationTarget(subFeatureId: string, ctx: ResolveContext): NavTarget {
  if (ctx.item?.href && ctx.item.href.startsWith("/")) return { kind: "route", href: ctx.item.href };
  return { kind: "tab", tab: resolveWorkspaceTab(subFeatureId, ctx) };
}
