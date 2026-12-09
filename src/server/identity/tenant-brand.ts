import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";

/** The tenant's own name and logo for the workspace header (tenant_settings.settings.branding). */
export type TenantBrand = { displayName: string | null; logoLight: string | null; logoDark: string | null };

/** Only same-origin image paths or HTTPS URLs are accepted; anything else is dropped. */
export function safeLogoUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 500) return null;
  if (/^\/api\/v1\/branding\/logo\/(light|dark)$/.test(value)) return value;
  if (/^\/images\/[\w./-]+\.(png|svg|webp)$/i.test(value)) return value.includes("..") ? null : value;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function brandFrom(settings: unknown): TenantBrand {
  const branding = settings && typeof settings === "object" ? (settings as { branding?: Record<string, unknown> }).branding : undefined;
  const name = typeof branding?.displayName === "string" ? branding.displayName.trim().slice(0, 60) : "";
  return { displayName: name || null, logoLight: safeLogoUrl(branding?.logoLight), logoDark: safeLogoUrl(branding?.logoDark) };
}

export async function loadTenantBrand(access: Access): Promise<TenantBrand> {
  const [rows] = await tenantTx(access, [sqlClient`select settings from tenant_settings where tenant_id = ${access.tenantId} limit 1`]);
  return brandFrom((rows as Array<{ settings: unknown }>)[0]?.settings);
}
