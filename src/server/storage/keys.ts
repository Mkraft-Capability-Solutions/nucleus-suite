const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `tenants/<tenantId>/docs/<documentId>/<versionId>` — identifiers only, so the key carries no PII or file name. */
export function objectKey(tenantId: string, documentId: string, versionId: string): string {
  for (const part of [tenantId, documentId, versionId]) {
    if (!UUID.test(part)) throw new Error("Storage keys are built from UUIDs only.");
  }
  return `tenants/${tenantId.toLowerCase()}/docs/${documentId.toLowerCase()}/${versionId.toLowerCase()}`;
}

export function tenantPrefix(tenantId: string): string {
  if (!UUID.test(tenantId)) throw new Error("Storage keys are built from UUIDs only.");
  return `tenants/${tenantId.toLowerCase()}/`;
}

/** True when `key` sits under the tenant's prefix; every read and delete is gated on this. */
export function keyBelongsToTenant(key: string, tenantId: string): boolean {
  return key.startsWith(tenantPrefix(tenantId)) && !key.includes("..");
}

export type BrandingAsset = "logo-light" | "logo-dark";

/** `tenants/<tenantId>/branding/<asset>` — the tenant's own logo files; one object per variant, overwritten on change. */
export function brandingKey(tenantId: string, asset: BrandingAsset): string {
  return `${tenantPrefix(tenantId)}branding/${asset}`;
}
