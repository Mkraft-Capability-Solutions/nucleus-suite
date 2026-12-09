import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";

/**
 * Event-driven workflow notifications (plan P0.3). In-app rows carry a message KEY plus ICU params, so
 * the client renders them in the viewer's locale (`workflow.notifications.*` in all 11 locales). Email
 * goes through `EmailProvider`; the default provider records a queued `notification_deliveries` row
 * (the real transport is plugged in per cell later). Delivery is idempotent on (event, recipient).
 */

export type NotificationMessage = { key: string; params: Record<string, string | number> };

export type EmailProvider = {
  readonly channel: "email";
  enqueue(access: Access, args: { notificationId: string; membershipId: string; message: NotificationMessage; dedupeKey: string }): Promise<void>;
};

/** Stub transport: persists the delivery request; no network call (no provider configured yet). */
export const outboxEmailProvider: EmailProvider = {
  channel: "email",
  async enqueue(access, args) {
    await tenantTx(access, [
      sqlClient`
        insert into notification_deliveries (tenant_id, notification_id, attributes)
        select ${access.tenantId}, ${args.notificationId}, ${JSON.stringify({ channel: "email", status: "queued", membership_id: args.membershipId, message_key: args.message.key, params: args.message.params, dedupe_key: args.dedupeKey })}::jsonb
        where not exists (select 1 from notification_deliveries d where d.tenant_id = ${access.tenantId} and d.attributes->>'dedupe_key' = ${args.dedupeKey})
      `,
    ]);
  },
};

let emailProvider: EmailProvider = outboxEmailProvider;
export function setEmailProvider(provider: EmailProvider): void {
  emailProvider = provider;
}

type Preference = { inapp: boolean; email: boolean; muted: string[] };

async function preferences(access: Access, membershipIds: string[]): Promise<Map<string, Preference>> {
  const [rows] = await tenantTx(access, [
    sqlClient`select membership_id, attributes from notification_preferences where tenant_id = ${access.tenantId} and membership_id = any(${membershipIds}::uuid[])`,
  ]);
  const result = new Map<string, Preference>();
  for (const row of rows as Array<{ membership_id: string; attributes: { channels?: { inapp?: boolean; email?: boolean }; muted_events?: string[] } }>) {
    result.set(row.membership_id, { inapp: row.attributes.channels?.inapp ?? true, email: row.attributes.channels?.email ?? false, muted: row.attributes.muted_events ?? [] });
  }
  return result;
}

/** Writes one in-app notification per recipient (unless muted) and queues email when opted in. Returns rows created. */
export async function notify(access: Access, args: { eventId: string; eventType: string; recipients: Array<string | null>; message: NotificationMessage; instanceId: string | null }): Promise<number> {
  const recipients = [...new Set(args.recipients.filter((value): value is string => Boolean(value)))];
  if (recipients.length === 0) return 0;
  const prefs = await preferences(access, recipients);
  let created = 0;
  for (const membershipId of recipients) {
    const pref = prefs.get(membershipId) ?? { inapp: true, email: false, muted: [] };
    if (pref.muted.includes(args.eventType)) continue;
    const dedupeKey = `${args.eventId}:${membershipId}`;
    const id = crypto.randomUUID();
    const [inserted] = await tenantTx(access, [
      sqlClient`
        insert into notifications (id, tenant_id, membership_id, workflow_instance_id, attributes)
        values (${id}, ${access.tenantId}, ${membershipId}, ${args.instanceId}::uuid,
          ${JSON.stringify({ message_key: args.message.key, params: args.message.params, event_type: args.eventType, read: false, dedupe_key: dedupeKey, channel: "inapp" })}::jsonb)
        on conflict do nothing
        returning id
      `,
    ]);
    if ((inserted as unknown[]).length === 0) continue;
    created += 1;
    if (pref.email) await emailProvider.enqueue(access, { notificationId: id, membershipId, message: args.message, dedupeKey: `${dedupeKey}:email` });
  }
  return created;
}
