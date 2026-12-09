import "server-only";

import { sqlClient } from "@/lib/db";

/**
 * Demo "view as" (owner directive 2026-12-08, migration 0078). The demo login of a company may view the product as any
 * other member of that company. The cookie only names the membership to view as; the database decides whether it is
 * honoured (app.persona_view_target: caller holds a grant, same active company, active target). Everyone else's cookie
 * is ignored, so setting it by hand changes nothing.
 */
export const VIEW_AS_COOKIE = "mkraft_view_as";
export const VIEW_AS_MAX_AGE_SECONDS = 60 * 60 * 12;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PersonaOption = { membershipId: string; name: string; email: string; roles: string[]; self: boolean };

/** The membership id named by the view-as cookie, or null (absent or malformed). */
export function viewAsTarget(headers: Headers): string | null {
  const match = (headers.get("cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${VIEW_AS_COOKIE}=([^;]+)`));
  const value = match?.[1] ? decodeURIComponent(match[1]) : null;
  return value && UUID.test(value) ? value : null;
}

/** The user to act as, when the real user may view as that membership; otherwise null. */
export async function personaUser(realUserId: string, targetMembershipId: string): Promise<{ userId: string; tenantId: string } | null> {
  const rows = (await sqlClient`select user_id, tenant_id from app.persona_view_target(${realUserId}, ${targetMembershipId}::uuid)`) as Array<{ user_id: string; tenant_id: string }>;
  const row = rows[0];
  return row ? { userId: row.user_id, tenantId: row.tenant_id } : null;
}

/** Members of the company the real user may view as; empty for everyone without a grant. */
export async function personaOptions(realUserId: string, tenantId: string): Promise<PersonaOption[]> {
  const rows = (await sqlClient`select membership_id, user_name, user_email, role_names, is_self from app.persona_view_options(${realUserId}, ${tenantId}::uuid)`) as Array<{ membership_id: string; user_name: string; user_email: string; role_names: string[] | null; is_self: boolean }>;
  return rows.map((row) => ({ membershipId: row.membership_id, name: row.user_name, email: row.user_email, roles: row.role_names ?? [], self: row.is_self }));
}
