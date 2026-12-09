import "server-only";
import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";

/** Marks every unread notification of the caller's membership read; returns the number changed. */
export async function markAllReadForMembership(access: Access): Promise<number> {
  const [rows] = await tenantTx(access, [
    sqlClient`update notifications set attributes = attributes || '{"read":true}'::jsonb
      where tenant_id = ${access.tenantId} and membership_id = ${access.context.membershipId}
        and coalesce(attributes->>'read', 'false') <> 'true' returning id`,
  ]);
  return (rows as unknown[]).length;
}
