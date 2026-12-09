/**
 * Module workspace tracker. There is one interface (no Classic/Redesigned switch); a module's
 * workspace view opens from its own menu item.
 */

export type RedesignStatus = "not_started" | "in_progress" | "under_testing" | "completed";

export type RedesignedModule = {
  label: string;
  status: RedesignStatus;
  /** Workspace tabs (MainWorkspace `activeTab`) the redesign replaces. */
  tabs: readonly string[];
};

/** The migration tracker in code. Keep docs/redesign/MODULE_TRACKER.md in step. */
export const REDESIGNED_MODULES: Record<string, RedesignedModule> = {
  core_hr: { label: "Core HR — people and organisation", status: "completed", tabs: ["people_core", "team"] },
  dashboards: { label: "Dashboards — consoles S1–S10", status: "completed", tabs: ["dashboard"] },
  documents: { label: "Documents — library by company, department and person", status: "completed", tabs: ["documents"] },
  attendance: { label: "Attendance — days, requests, exceptions, overtime and rules", status: "under_testing", tabs: ["attendance"] },
  leave: { label: "Leave — balances, requests, register, comp-off and rules", status: "under_testing", tabs: ["leaves"] },
  lifecycle: { label: "Lifecycle — joiners, exits and onboarding templates", status: "under_testing", tabs: ["onboarding"] },
  shell: { label: "Shell — top bar, navigation, quick actions", status: "completed", tabs: [] },
  attendance: { label: "Time & attendance — my attendance, team, requests, exceptions, overtime, rules", status: "completed", tabs: ["attendance"] },
  leave: { label: "Leave — my leave, approvals, who's away, all requests, comp-off, policies", status: "completed", tabs: ["leaves"] },
  lifecycle: { label: "Onboarding & exit — joiners, exits, checklists", status: "completed", tabs: ["onboarding"] },
};

/** The redesigned module that owns a workspace tab, if its redesign is complete. */
export function redesignedModuleForTab(tab: string | null | undefined): string | null {
  if (!tab) return null;
  for (const [key, module] of Object.entries(REDESIGNED_MODULES)) {
    if (module.status === "completed" && module.tabs.includes(tab)) return key;
  }
  return null;
}
