/**
 * Local test aid: signs in as every login account through the running app and reports which ones work.
 *
 *   npx tsx scripts/audit/check-logins.ts                       check every account against http://localhost:9000
 *   npx tsx scripts/audit/check-logins.ts --base http://localhost:3100
 *   npx tsx scripts/audit/check-logins.ts --write-credentials   also writes docs/user/INTERNAL-LOGIN-CREDENTIALS.md
 *   npx tsx scripts/audit/check-logins.ts --write-live-doc      fills the real passwords + sign-in result into
 *                                                               docs/user/ACCESS-LOGIN-LIVE.md (git-ignored, local only)
 *
 * Passwords come from .env.local at run time (N_DEFAULT_PASSWORD; FRESH_SUPERADMIN_PASSWORD for super_admin and
 * saas_admin). The console output never contains a password or a connection string.
 *
 * It first checks that DATABASE_URL (what the app reads) and MIGRATION_DATABASE_URL (what scripts/admin/set-passwords.ts
 * writes) are the same database. If they are not, passwords set by the script never reach the app.
 *
 * --write-credentials writes the passwords in plain text to docs/user/INTERNAL-LOGIN-CREDENTIALS.md, which is
 * git-ignored (.gitignore: INTERNAL*.*) and created with owner-only permissions. Local testing only; never commit it.
 */
import { createHash } from "node:crypto";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? argv[index + 1] : undefined;
};
const BASE = flag("base") ?? process.env.VERIFY_BASE_URL ?? "http://localhost:9000";
const CREDENTIALS_FILE = "docs/user/INTERNAL-LOGIN-CREDENTIALS.md";
const LIVE_DOC = "docs/user/ACCESS-LOGIN-LIVE.md";
const PAUSE_MS = 400;

type Account = { email: string; name: string; company: string; role: string; privileged: boolean };
type Result = Account & { variable: string; outcome: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A fingerprint of host + database name, so two URLs can be compared without printing either. */
function databaseFingerprint(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return createHash("sha256").update(`${parsed.hostname.split(".").slice(-4).join(".")}|${parsed.hostname.split(".")[0].replace(/-pooler$/, "")}|${parsed.pathname}`).digest("hex").slice(0, 12);
  } catch {
    return null;
  }
}

async function loadAccounts(url: string): Promise<Account[]> {
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  try {
    const rows = (await pool.query<Account>(`
      select u.email,
             coalesce(u.name, '') as name,
             coalesce(string_agg(distinct t.name, ', '), '(platform)') as company,
             coalesce(string_agg(distinct r.name, ', '), string_agg(distinct g.role_code, ', '), '') as role,
             bool_or(g.role_code in ('super_admin', 'saas_admin')) is true as privileged
        from "user" u
        join account a on a.user_id = u.id and a.provider_id = 'credential'
        left join memberships m on m.user_id = u.id and m.status = 'active'
        left join tenants t on t.id = m.tenant_id
        left join membership_roles mr on mr.membership_id = m.id and mr.revoked_at is null
        left join roles r on r.id = mr.role_id
        left join platform.role_grants g on g.user_id = u.id and g.revoked_at is null
       group by u.email, u.name
       order by 3, 1`)).rows;
    return rows;
  } finally {
    await pool.end();
  }
}

async function tryLogin(email: string, password: string): Promise<string> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const response = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ email, password }),
    }).catch((error: unknown) => ({ ok: false, status: 0, error } as const));
    if ("error" in response) return "APP_NOT_REACHABLE";
    if (response.ok) return "OK";
    if (response.status === 429) {
      await sleep(2000 * (attempt + 1));
      continue;
    }
    const body = (await response.json().catch(() => ({}))) as { code?: string };
    return body.code ?? `HTTP_${response.status}`;
  }
  return "RATE_LIMITED";
}

async function main(): Promise<void> {
  const appUrl = process.env.DATABASE_URL;
  const scriptUrl = process.env.MIGRATION_DATABASE_URL;
  if (!appUrl) throw new Error("DATABASE_URL is not set in .env.local.");
  const same = databaseFingerprint(appUrl) !== null && databaseFingerprint(appUrl) === databaseFingerprint(scriptUrl);
  console.info(`App database (DATABASE_URL) and password-script database (MIGRATION_DATABASE_URL): ${scriptUrl ? (same ? "SAME" : "DIFFERENT") : "MIGRATION_DATABASE_URL not set"}`);
  if (scriptUrl && !same) {
    console.info("  → Passwords set by scripts/admin/set-passwords.ts went to a different database than the app reads.");
    console.info("    Point MIGRATION_DATABASE_URL at the owner role of the SAME database/branch as DATABASE_URL, then re-run");
    console.info("    npx tsx scripts/admin/set-passwords.ts --bulk --apply");
  }

  // Accounts are listed from the database the APP uses (the owner URL when it is the same database, for read rights).
  const accounts = await loadAccounts(same && scriptUrl ? scriptUrl : appUrl);
  const passwords: Record<string, string | undefined> = {
    N_DEFAULT_PASSWORD: process.env.N_DEFAULT_PASSWORD,
    FRESH_SUPERADMIN_PASSWORD: process.env.FRESH_SUPERADMIN_PASSWORD,
  };
  const results: Result[] = [];
  for (const account of accounts) {
    const variable = account.privileged ? "FRESH_SUPERADMIN_PASSWORD" : "N_DEFAULT_PASSWORD";
    const password = passwords[variable];
    const outcome = password ? await tryLogin(account.email, password) : `${variable}_NOT_SET`;
    results.push({ ...account, variable, outcome });
    console.info(`${outcome === "OK" ? "OK  " : "FAIL"}  ${account.email.padEnd(36)} ${variable.padEnd(26)} ${outcome}`);
    await sleep(PAUSE_MS);
  }
  const ok = results.filter((result) => result.outcome === "OK").length;
  console.info(`\n${ok} of ${results.length} accounts signed in at ${BASE}.`);
  const failures = [...new Set(results.filter((r) => r.outcome !== "OK").map((r) => r.outcome))];
  if (failures.includes("WRONG_PASSWORD")) console.info("WRONG_PASSWORD: the app's database has a different password for these accounts (see the database check above).");
  if (failures.includes("UNKNOWN_EMAIL")) console.info("UNKNOWN_EMAIL: the account is not in the app's database.");
  if (failures.includes("APP_NOT_REACHABLE")) console.info(`APP_NOT_REACHABLE: start the app at ${BASE} first.`);

  if (argv.includes("--write-live-doc")) writeLiveDoc(results);

  if (argv.includes("--write-credentials")) {
    const lines = [
      "# Local login credentials (INTERNAL, git-ignored, never commit)",
      "",
      `Generated ${new Date().toISOString()} by scripts/audit/check-logins.ts against ${BASE}. Local testing only.`,
      "",
      "| Company | Role | Name | Email | Password | Sign-in check |",
      "|---|---|---|---|---|---|",
      ...results.map((r) => `| ${r.company} | ${r.role || "—"} | ${r.name} | ${r.email} | ${passwords[r.variable] ?? "(not set)"} | ${r.outcome} |`),
      "",
    ];
    writeFileSync(CREDENTIALS_FILE, lines.join("\n"), { mode: 0o600 });
    console.info(`Wrote ${CREDENTIALS_FILE} (git-ignored, owner-only).`);
  }
}

/**
 * Owner request (local testing only): put the real passwords into docs/user/ACCESS-LOGIN-LIVE.md in place of the
 * environment-variable names, and record each account's sign-in result. docs/ is git-ignored and excluded from Vercel
 * deploys; the file is rewritten owner-only (0600). Values come from .env.local and are never printed.
 */
function writeLiveDoc(results: Result[]): void {
  const outcomeByEmail = new Map(results.map((result) => [result.email.toLowerCase(), result.outcome]));
  const lines = readFileSync(LIVE_DOC, "utf8").split("\n");
  const header = lines.findIndex((line) => line.startsWith("|") && line.includes("Email") && line.includes("Password"));
  if (header < 0) throw new Error(`${LIVE_DOC}: account table not found.`);
  const columns = lines[header].split("|").map((cell) => cell.trim());
  const passwordColumn = columns.findIndex((cell) => cell.startsWith("Password"));
  const emailColumn = columns.indexOf("Email");
  columns[passwordColumn] = "Password";
  if (!columns.includes("Sign-in check")) columns.splice(columns.length - 1, 0, "Sign-in check");
  lines[header] = columns.join(" | ").trim();
  lines[header + 1] = `|${columns.slice(1, -1).map(() => "---").join("|")}|`;
  let replaced = 0;
  for (let index = header + 2; index < lines.length; index += 1) {
    if (!lines[index].startsWith("|")) continue;
    const cells = lines[index].split("|").map((cell) => cell.trim());
    if (!(cells[emailColumn] ?? "").includes("@")) continue;
    // Replace every environment-variable name in the password cell with its value ("(+ authenticator)" notes stay).
    cells[passwordColumn] = cells[passwordColumn].replace(/\b[A-Z][A-Z0-9_]{3,}\b/g, (name) => {
      const value = process.env[name];
      if (value === undefined) return name;
      replaced += 1;
      return value;
    });
    const email = cells[emailColumn]?.toLowerCase() ?? "";
    const check = outcomeByEmail.get(email) ?? "not checked";
    if (cells.length === columns.length - 1) cells.splice(cells.length - 1, 0, check);
    else cells[columns.indexOf("Sign-in check")] = check;
    lines[index] = cells.join(" | ").trim();
  }
  const text = lines.join("\n").replace(
    /\*\*No password is written here\*\*: the \*Password\* column names the environment variable in `\.env\.local` that\s+holds it\./,
    `**Local testing only — this file holds real passwords** (written by \`npx tsx scripts/audit/check-logins.ts --write-live-doc\` on ${new Date().toISOString().slice(0, 10)}). docs/ is git-ignored and excluded from deploys; never commit, copy or share it.`,
  );
  writeFileSync(LIVE_DOC, text, { mode: 0o600 });
  chmodSync(LIVE_DOC, 0o600);
  console.info(`Updated ${LIVE_DOC}: ${replaced} password cell(s) filled, sign-in result per account (owner-only file, git-ignored).`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "check-logins failed");
  process.exit(1);
});
