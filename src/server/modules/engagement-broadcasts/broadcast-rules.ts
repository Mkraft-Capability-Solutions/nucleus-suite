import { parseAudienceRule } from "@/server/modules/hrms-shared/engagement-announcement-register";

/**
 * Who may address whom.
 *
 * - Group leadership (the super admin) speaks for the corporation: everyone, a
 *   whole industry, or any narrower slice.
 * - HR addresses a company, entity, department, location or named people, but a
 *   group-wide or industry-wide broadcast is reserved for leadership.
 * - A manager addresses their own reporting line and nobody else. Other clauses
 *   may narrow that team further but can never widen it.
 * - Everyone else reads announcements and does not publish them.
 */
export type BroadcastPersona = "super_admin" | "hr" | "manager" | "employee";

export function broadcastRefusal(persona: BroadcastPersona, rule: string, ownEmployeeCode: string | null): string {
  if (persona === "employee") return "Only group leadership, HR and managers can publish announcements.";
  const parsed = parseAudienceRule(rule);
  if ("error" in parsed) return parsed.error;
  if (persona === "super_admin") return "";
  if (persona === "hr") {
    if (parsed.everyone) return "A group-wide broadcast is reserved for group leadership. Address a company, entity, department or location instead.";
    if (parsed.clauses.some((clause) => clause.key === "industry")) return "An industry-wide broadcast is reserved for group leadership.";
    return "";
  }
  if (!ownEmployeeCode) return "Your login is not linked to an employee record, so there is no team to address.";
  const team = parsed.clauses.find((clause) => clause.key === "team");
  const own = ownEmployeeCode.trim().toLowerCase();
  if (parsed.everyone || !team || team.values.length !== 1 || team.values[0]!.trim().toLowerCase() !== own) {
    return `Managers can only address their own reporting line (team:${ownEmployeeCode}).`;
  }
  return "";
}
