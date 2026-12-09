/**
 * Generates each demo company's logo (code-drawn SVG), uploads it through the S3 FileStore and records it on
 * tenant_settings.settings.branding. Idempotent: the same SVG overwrites the same object key.
 *   npx tsx scripts/admin/brand-companies.ts            dry run (prints what would change)
 *   npx tsx scripts/admin/brand-companies.ts --apply    writes the bucket objects and the settings
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";
import sharp from "sharp";
import { s3Config } from "../../src/server/storage/config";
import { brandingKey } from "../../src/server/storage/keys";
import { S3FileStore } from "../../src/server/storage/s3-store";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

type Design = { slug: string; displayName: string; accent: string; svg: (ink: string, sub: string) => string };
let MARK = "";
const FONT = "Inter, 'Helvetica Neue', Arial, sans-serif";
const frame = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="160" viewBox="0 0 640 160" role="img">${body}</svg>`;
const text = (x: number, y: number, size: number, weight: number, fill: string, value: string, spacing = 0) =>
  `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}" fill="${fill}">${value}</text>`;

const DESIGNS: Design[] = [
  { slug: "nucleus-suite", displayName: "Nucleus HRMS Solution", accent: "#3F51B5",
    svg: (ink, sub) => frame(`<image href="${MARK}" x="12" y="16" width="128" height="128"/>${text(160, 84, 52, 700, ink, "Nucleus")}${text(162, 120, 22, 500, sub, "HRMS Solution Pvt. Ltd.", 1)}`) },
  { slug: "nucleus-hrms", displayName: "Nucleus HRMS", accent: "#6D3FC4",
    svg: (ink, sub) => frame(`<image href="${MARK}" x="12" y="16" width="128" height="128"/>${text(160, 82, 50, 700, ink, "Nucleus")}${text(162, 120, 28, 600, "#6D3FC4", "HRMS", 6)}${text(272, 120, 20, 500, sub, "Pvt. Ltd.", 1)}`) },
  { slug: "vindhya-precision", displayName: "Vindhya Precision Industries", accent: "#0F766E",
    svg: (ink, sub) => frame(`<polygon points="80,12 138,46 138,114 80,148 22,114 22,46" fill="#0F766E"/><polygon points="80,30 123,55 123,105 80,130 37,105 37,55" fill="none" stroke="#FFFFFF" stroke-width="3" opacity="0.55"/>${text(80, 98, 46, 800, "#FFFFFF", "VP", 0).replace('<text', '<text text-anchor="middle"')}${text(162, 80, 44, 800, ink, "VINDHYA", 5)}${text(164, 118, 19, 600, sub, "PRECISION INDUSTRIES", 4)}`) },
  { slug: "vindhya-components", displayName: "Vindhya Components", accent: "#B45309",
    svg: (ink, sub) => frame(`<rect x="14" y="14" width="132" height="132" rx="30" fill="#B45309"/><circle cx="64" cy="80" r="34" fill="none" stroke="#FFFFFF" stroke-width="9"/><circle cx="96" cy="80" r="34" fill="none" stroke="#FFFFFF" stroke-width="9" opacity="0.6"/>${text(168, 80, 44, 800, ink, "VINDHYA", 5)}${text(170, 118, 20, 600, sub, "COMPONENTS", 7)}`) },
];

async function main() {
  // 128px keeps the SVG inside the tenant logo budget (the product mark is 510px).
  MARK = `data:image/png;base64,${(await sharp(readFileSync(path.join(process.cwd(), "public/images/logo-sqr.png"))).resize(128, 128).png({ compressionLevel: 9, palette: true }).toBuffer()).toString("base64")}`;
  const apply = process.argv.includes("--apply");
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL, max: 1 });
  const cfg = s3Config();
  if (apply && !cfg) throw new Error("The bucket is not configured; refusing to write logos inline.");
  const store = cfg ? new S3FileStore(cfg) : null;
  const preview = path.join("/private/tmp/claude-501/docs-preview", "logos");
  mkdirSync(preview, { recursive: true });
  try {
    for (const design of DESIGNS) {
      const tenant = (await pool.query("select id::text from tenants where slug = $1", [design.slug])).rows[0] as { id: string } | undefined;
      if (!tenant) { console.log(`${design.slug}: tenant not found, skipped`); continue; }
      const light = Buffer.from(design.svg("#14213D", "#5B6475"), "utf8");
      const dark = Buffer.from(design.svg("#F4F6FA", "#B8C0CF"), "utf8");
      writeFileSync(path.join(preview, `${design.slug}-light.svg`), light);
      writeFileSync(path.join(preview, `${design.slug}-dark.svg`), dark);
      const keys = { light: brandingKey(tenant.id, "logo-light"), dark: brandingKey(tenant.id, "logo-dark") };
      console.log(`${design.slug}: ${apply ? "applying" : "dry run"} light ${light.length}B dark ${dark.length}B`);
      if (!apply || !store) continue;
      await store.put(keys.light, light, { contentType: "image/svg+xml", sha256: createHash("sha256").update(light).digest("hex") });
      await store.put(keys.dark, dark, { contentType: "image/svg+xml", sha256: createHash("sha256").update(dark).digest("hex") });
      const branding = { displayName: design.displayName, logoLight: "/api/v1/branding/logo/light", logoDark: "/api/v1/branding/logo/dark", logoObjectKeyLight: keys.light, logoObjectKeyDark: keys.dark, accent: design.accent };
      await pool.query(
        `update tenant_settings set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{branding}', coalesce(settings->'branding', '{}'::jsonb) || $2::jsonb), updated_at = now() where tenant_id = $1::uuid`,
        [tenant.id, JSON.stringify(branding)],
      );
    }
  } finally { await pool.end(); }
}
main().catch((error) => { console.error((error as Error).message); process.exit(1); });
