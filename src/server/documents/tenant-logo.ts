import "server-only";

import { existsSync } from "node:fs";
import path from "node:path";

const PUBLIC_IMAGE = /^\/images\/[\w./-]+\.(svg|png|webp)$/i;

/** A logo path under the app's own public images, or null (never a remote URL or a path outside /images). */
export function safeLogoPath(value: string | null | undefined): string | null {
  return value && PUBLIC_IMAGE.test(value) && !value.includes("..") ? value : null;
}

/**
 * The company's logo: the one set in its branding, else its own mark shipped with the app
 * (`public/images/tenants/<slug>.svg`), else null (the documents then show the company's initials).
 */
export function tenantLogoPath(branding: string | null | undefined, slug: string | null | undefined): string | null {
  const configured = safeLogoPath(branding);
  if (configured) return configured;
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) return null;
  const shipped = `/images/tenants/${slug}.svg`;
  return existsSync(path.join(process.cwd(), "public", shipped)) ? shipped : null;
}
