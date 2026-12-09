import "server-only";

import { sqlClient } from "@/lib/db";
import { PDF_DEFAULT_ACCENT, parseHexColor, type PdfImage } from "@/lib/documents/branded-pdf";
import { documentLabels } from "@/lib/documents/labels";
import { emptyIdentity, type CompanyIdentity } from "@/lib/documents/company-header";
import { tenantTx, type Access } from "@/server/platform/access";
import { fileStore } from "@/server/storage";
import { loadLogoImage } from "./logo-image";
import { tenantLogoPath } from "./tenant-logo";

type Json = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() && !/^(null|undefined)$/i.test(value.trim()) ? value.trim() : null);

/** Letterhead fields HR admins may edit: `tenant_settings.settings.letterhead`. */
export const LETTERHEAD_FIELDS = ["addressLines", "contactLine", "footerNote", "signatoryName", "signatoryDesignation", "accent"] as const;

/**
 * The company's own identity for a generated document: legal entity (name, registrations, address), tenant
 * branding (logo from the bucket, accent) and the editable letterhead. Every value is on record or absent.
 */
export async function loadCompanyIdentity(access: Access, opts: { legalEntityId?: string | null; locale?: string } = {}): Promise<CompanyIdentity> {
  const [tenants, entities, signatories] = await tenantTx(access, [
    sqlClient`select coalesce(nullif(t.legal_name, ''), t.name) as name, t.slug, s.settings as settings from tenants t left join tenant_settings s on s.tenant_id = t.id where t.id = ${access.tenantId} limit 1`,
    sqlClient`select legal_name, attributes from legal_entities where tenant_id = ${access.tenantId} and status = 'active'
      order by (id = ${opts.legalEntityId ?? null}) desc nulls last, created_at limit 1`,
    sqlClient`select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) as name, designation from employees
      where tenant_id = ${access.tenantId} and status = 'active' and designation ~* '(head.*(hr|human)|(hr|human).*(head|director|manager))'
      order by designation_level nulls last, employee_code limit 1`,
  ]);
  const tenant = (tenants as Array<{ name: string | null; slug: string | null; settings: Json | null }>)[0];
  const entity = (entities as Array<{ legal_name: string | null; attributes: Json | null }>)[0];
  const signatory = (signatories as Array<{ name: string | null; designation: string | null }>)[0];
  const settings = (tenant?.settings ?? {}) as Json;
  const branding = (settings.branding ?? {}) as Json;
  const logo = await loadLogoImage(fileStore(), access.tenantId, {
    objectKey: text(branding.logoObjectKeyLight),
    publicPath: tenantLogoPath(text(branding.logoLight), tenant?.slug),
  });
  return buildCompanyIdentity({ tenantName: tenant?.name ?? null, settings, entity: entity ?? null, signatory: signatory ?? null, logo, locale: opts.locale });
}

/** Pure assembly of the identity from the rows read; unit-tested without a database. */
export function buildCompanyIdentity(input: { tenantName: string | null; settings: Json; entity: { legal_name: string | null; attributes: Json | null } | null; signatory: { name: string | null; designation: string | null } | null; logo: PdfImage | null; locale?: string }): CompanyIdentity {
  const { entity, signatory, settings } = input;
  const branding = (settings.branding ?? {}) as Json;
  const letterhead = (settings.letterhead ?? {}) as Json;
  const attributes = (entity?.attributes ?? {}) as Json;
  const t = documentLabels(input.locale).payslip;

  const legalName = text(entity?.legal_name) ?? text(input.tenantName) ?? "";
  const identity = emptyIdentity(legalName);
  identity.displayName = text(branding.displayName);
  const addressLines = Array.isArray(letterhead.addressLines) ? (letterhead.addressLines as unknown[]).map(text).filter((line): line is string => Boolean(line)) : [];
  const city = text(attributes.city);
  const cityLine = [city, [text(attributes.state), text(attributes.pin)].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const structured = [text(attributes.address_line1), text(attributes.address_line2), cityLine || null].filter((line): line is string => Boolean(line));
  const registered = text(attributes.registered_office);
  identity.addressLines = addressLines.length ? addressLines : structured.length ? structured : registered ? [registered] : [];
  identity.registeredOffice = identity.addressLines.join(", ") || null;
  identity.website = text(attributes.website) ?? text(letterhead.website);
  identity.email = text(attributes.email) ?? text(letterhead.email);
  identity.contactLine = text(letterhead.contactLine) ?? ([text(attributes.phone), identity.email, identity.website].filter(Boolean).join("  |  ") || null);
  identity.cin = text(attributes.cin);
  identity.registrations = [
    [t.cin, text(attributes.cin)], [t.pan_company, text(attributes.pan)], [t.tan, text(attributes.tan)], [t.gstin, text(attributes.gstin)],
    [t.pf, text(attributes.pf_code)], [t.esi, text(attributes.esi_code) ?? text(attributes.esic_code)], [t.pt, text(attributes.pt_registration)],
  ].filter((entry): entry is [string, string] => Boolean(entry[1])).map(([label, value]) => ({ label, value }));
  identity.accent = parseHexColor(letterhead.accent) ?? parseHexColor(branding.accent) ?? PDF_DEFAULT_ACCENT;
  identity.letterhead = {
    footerNote: text(letterhead.footerNote),
    signatoryName: text(letterhead.signatoryName) ?? text(signatory?.name),
    signatoryDesignation: text(letterhead.signatoryDesignation) ?? text(signatory?.designation),
  };
  identity.logo = input.logo;
  return identity;
}
