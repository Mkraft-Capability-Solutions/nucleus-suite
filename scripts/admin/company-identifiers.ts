/**
 * Gives every company's legal entity its own identifiers and full registered address (legal_entities.attributes),
 * then fails if two companies share any identifier. Workbook values (CIN, PAN, PF, GSTIN of nucleus-suite and both
 * Vindhya companies) are kept; nucleus-hrms, which had copied nucleus-suite's, gets its own fictional, format-valid
 * set, and every company gets the fields the workbook does not carry (TAN, ESI, PT, address).
 *   npx tsx scripts/admin/company-identifiers.ts            dry run
 *   npx tsx scripts/admin/company-identifiers.ts --apply
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { IDENTIFIER_KEYS, buildGstin, findSharedIdentifiers, identifierProblems, type IdentifierKey } from "../../src/lib/documents/identifiers";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

type Fields = Record<string, string>;
const ADDRESS = (line1: string, line2: string, city: string, state: string, stateCode: string, pin: string): Fields => ({ address_line1: line1, address_line2: line2, city, state, state_code: stateCode, pin });

/** `force` fields replace what is stored; the rest only fill gaps. */
const PLAN: Record<string, { force: Fields; fill: Fields }> = {
  "nucleus-suite": {
    force: {},
    fill: { tan: "BLRN04817C", esi_code: "53000412960001001", pt_registration: "29140267351", ...ADDRESS("4th Floor, Nucleus Tower, Outer Ring Road", "Marathahalli", "Bengaluru", "Karnataka", "KA", "560103") },
  },
  "nucleus-hrms": {
    force: { cin: "U72200MH2021PTC364518", pan: "AAGCN5927R", gstin: buildGstin("27", "AAGCN5927R"), pf_code: "MH/PUN/0187342" },
    fill: { tan: "PNEN11926B", esi_code: "33000771250000999", pt_registration: "27220541881P", ...ADDRESS("Unit 802, Cyber Square, Baner Road", "Baner", "Pune", "Maharashtra", "MH", "411045") },
  },
  "vindhya-precision": {
    force: {},
    fill: { tan: "BLRV07251D", esi_code: "53000388120001001", pt_registration: "29140198442", ...ADDRESS("Plot 14, Peenya Industrial Area, 1st Stage", "Phase II", "Bengaluru", "Karnataka", "KA", "560058") },
  },
  "vindhya-components": {
    force: {},
    fill: { tan: "HYDV03318E", esi_code: "63000215570001001", pt_registration: "36080215573", ...ADDRESS("Survey No. 112, Medchal Industrial Park", "Kompally Road", "Medchal", "Telangana", "TG", "501401") },
  },
};

async function main() {
  const apply = process.argv.includes("--apply");
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL, max: 1 });
  try {
    for (const [slug, plan] of Object.entries(PLAN)) {
      const row = (await pool.query("select le.id::text, le.attributes from legal_entities le join tenants t on t.id = le.tenant_id where t.slug = $1 and le.status = 'active' order by le.created_at limit 1", [slug])).rows[0] as { id: string; attributes: Fields } | undefined;
      if (!row) { console.log(`${slug}: no legal entity`); continue; }
      const next: Fields = { ...plan.fill, ...row.attributes, ...plan.force };
      const changed = Object.keys(next).filter((key) => next[key] !== row.attributes[key]);
      console.log(`${slug}: ${changed.length ? `${apply ? "setting" : "would set"} ${changed.join(", ")}` : "up to date"}`);
      if (apply && changed.length) await pool.query("update legal_entities set attributes = attributes || $2::jsonb, updated_at = now() where id = $1::uuid", [row.id, JSON.stringify(Object.fromEntries(changed.map((key) => [key, next[key]])))]);
    }
    const rows = (await pool.query("select t.slug, le.attributes from legal_entities le join tenants t on t.id = le.tenant_id where le.status = 'active'")).rows as Array<{ slug: string; attributes: Fields }>;
    const companies = rows.map((row) => ({ slug: row.slug, values: Object.fromEntries(IDENTIFIER_KEYS.map((key: IdentifierKey) => [key, row.attributes[key]])) }));
    const shared = findSharedIdentifiers(companies);
    for (const entry of shared) console.error(`SHARED ${entry.key} ${entry.value}: ${entry.slugs.join(", ")}`);
    for (const row of rows) { const problems = identifierProblems(Object.fromEntries(IDENTIFIER_KEYS.map((key) => [key, row.attributes[key]])), row.attributes.state_code ?? null); console.log(`${row.slug}: ${problems.length ? problems.join("; ") : "identifiers valid"}`); }
    if (shared.length && apply) process.exitCode = 1;
  } finally { await pool.end(); }
}
main().catch((error) => { console.error((error as Error).message); process.exit(1); });
