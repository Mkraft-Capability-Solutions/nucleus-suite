/**
 * Client-side console (S1…S10) resolution for the dashboard workspace.
 *
 * The server (`tenant/entitlements` → `cockpits`, `defaultConsole`) is authoritative for which cockpits a member may
 * open: it applies each cockpit's permissions, audience and operational role codes. The persona's static console list
 * (UI config) only orders the consoles and contributes non-cockpit ids; it must never drop a cockpit the server serves,
 * otherwise a recruiter or time-office member (persona EMPLOYEE) would lose their own console and land on Employee Home.
 */

const COCKPIT_CODE = /^S\d+$/i;

export function isCockpitCode(id: string): boolean {
  return COCKPIT_CODE.test(id);
}

/**
 * Console ids this member may open: the persona list filtered by the server cockpits, followed by any server cockpit
 * the persona list does not name. Before the server answers (`serverCockpits === null`) the persona list is used.
 */
export function resolvePermittedConsoles(roleConsoleIds: readonly string[], serverCockpits: readonly string[] | null): string[] {
  if (!serverCockpits) return [...roleConsoleIds];
  const served = serverCockpits.map((code) => code.toUpperCase());
  const fromPersona = roleConsoleIds.filter((id) => !isCockpitCode(id) || served.includes(id.toUpperCase()));
  const extra = served.filter((code) => !fromPersona.some((id) => id.toUpperCase() === code));
  return [...fromPersona, ...extra];
}

/**
 * The console to show: the requested one when permitted, otherwise the server's landing console when permitted,
 * otherwise the first permitted console, otherwise `fallback`.
 */
export function resolveActiveConsole(
  requested: string | null | undefined,
  permitted: readonly string[],
  landing: string | null | undefined,
  fallback: string,
): string {
  if (requested && permitted.includes(requested)) return requested;
  if (landing && permitted.includes(landing)) return landing;
  return permitted[0] ?? fallback;
}
