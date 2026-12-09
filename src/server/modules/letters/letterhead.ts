import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { loadCompanyIdentity } from "@/server/documents/company-identity";
import { enforce, tenantTx, uuidOrNull, type Access } from "@/server/platform/access";

/**
 * The company letterhead template: `tenant_settings.settings.letterhead`, next to the branding it extends. The
 * default is built from the legal entity and branding (see `loadCompanyIdentity`); HR admins override any field.
 */
export const letterheadSchema = z.object({
  addressLines: z.array(z.string().trim().min(1).max(160)).max(4).optional(),
  contactLine: z.string().trim().max(200).nullish(),
  footerNote: z.string().trim().max(200).nullish(),
  signatoryName: z.string().trim().max(120).nullish(),
  signatoryDesignation: z.string().trim().max(120).nullish(),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i).nullish(),
});
export type LetterheadInput = z.infer<typeof letterheadSchema>;

/** What the letterhead currently prints (stored overrides merged over the entity-derived default). */
export async function getLetterhead(access: Access) {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const identity = await loadCompanyIdentity(access);
  return {
    legalName: identity.legalName,
    addressLines: identity.addressLines,
    contactLine: identity.contactLine,
    registrations: identity.registrations,
    footerNote: identity.letterhead.footerNote,
    signatoryName: identity.letterhead.signatoryName,
    signatoryDesignation: identity.letterhead.signatoryDesignation,
    hasLogo: identity.logo !== null,
  };
}

export async function saveLetterhead(access: Access, input: LetterheadInput, requestId: string) {
  enforce(access.context, "employee.write", { tenantId: access.tenantId });
  const clean = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  await tenantTx(access, [
    sqlClient`update tenant_settings set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{letterhead}', ${JSON.stringify(clean)}::jsonb), updated_at = now() where tenant_id = ${access.tenantId}`,
    sqlClient`insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'letters.letterhead_update', 'tenant_settings', ${access.tenantId}, 'Letterhead updated', ${JSON.stringify(clean)}::jsonb, ${uuidOrNull(requestId)}::uuid)`,
  ]);
  return getLetterhead(access);
}
