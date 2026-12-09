/**
 * Which workspace configuration resources (the legacy readData() namespaces served by /api/workspace-data) each part
 * of the workspace reads, so a page downloads only those instead of the whole configuration bundle.
 *
 * - The shell set is loaded before the workspace shell's code runs: several of its modules read configuration while
 *   they are evaluated, and the first screen (header, menus, dashboard) renders from it.
 * - A view set is loaded right before that view's code (see the dynamic imports in MainWorkspace.js).
 * - Session resources depend on the signed-in member's organisation (its Sample data switch): they are requested apart
 *   from the global configuration, never shared between sessions and never cached as immutable.
 *
 * workspace-resources.test.ts walks the import graph and fails when a module that reads a resource can run before that
 * resource is loaded. Plain .mjs (not .ts) because workspace-data.mjs imports it and Node scripts import that file.
 */

/** Global configuration read by the shell's modules and the landing dashboards, plus the session workbook. */
export const WORKSPACE_SHELL_RESOURCES = Object.freeze([
    'components.AppWorkspace',
    'components.Charts.NucleusChart',
    'components.Charts.theme',
    'components.Navigation.DualPaneNav',
    'components.Workspace.MainWorkspace',
    'components.Workspace.TopNav',
    'components.auth.RoleProtected',
    'leave.workflow',
    'lib.navigation-access',
    'lib.operational-module-registry',
    'navigation.catalog',
    'picklists.catalog',
    'services.erpAndComplianceService',
    'services.establishmentService',
    'services.leaveEngine',
    'services.payrollAdjacenciesService',
    'services.timeOfficeEngine',
    'services.workCalendarService',
    'workbook',
]);

/** Configuration read only by one view's code; loaded on demand right before that view is imported. */
export const WORKSPACE_VIEW_RESOURCES = Object.freeze({
    people: Object.freeze(['lib.demo-workbook-adapter']),
    analytics: Object.freeze(['lib.mis-reporting']),
});

/** Resources whose content depends on the signed-in session; everything else is the same for every member. */
export const WORKSPACE_SESSION_RESOURCES = Object.freeze(['workbook']);
