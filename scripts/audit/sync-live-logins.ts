/**
 * Owner request (local testing only): make every login in docs/user/ACCESS-LOGIN-LIVE.md work with the password the
 * file defines, and record the result in the file itself.
 *
 *   npx tsx scripts/audit/sync-live-logins.ts            check only: no database writes, doc updated with PASS/FAIL
 *   npx tsx scripts/audit/sync-live-logins.ts --reset    also resets every account whose password does not match
 *   npx tsx scripts/audit/sync-live-logins.ts --add-missing   first appends every database login the file does not list,
 *                                                          with the tenant default password variable (N_DEFAULT_PASSWORD)
 *
 * Fast: no running app is needed. Each candidate password is verified against the stored Better Auth hash (the same
 * check sign-in performs), in parallel. For each account:
 *   - candidates = the row's password cell (a literal, or an environment-variable name resolved from .env.local),
 *     plus every other password the file lists for the same email;
 *   - the first candidate that matches the stored hash wins → Status PASS;
 *   - none matches and --reset → the row's own defined password is hashed and written (sessions revoked, recorded in
 *     auth_security_events), then re-verified → Status PASS;
 *   - otherwise Status FAIL with the reason in "Sign-in check".
 * The working password replaces the variable name in the Password cell, and "Sign-in check" gets the check time.
 * Accounts in the database that the file does not list are reported (count and email only) and left unchanged,
 * unless --add-missing appends them first (then they are checked, and with --reset set, like every other row).
 *
 * docs/ is git-ignored and excluded from deploys; the file is rewritten owner-only (0600). Console output never
 * contains a password or a connection string.
 */
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const LIVE_DOC = "docs/user/ACCESS-LOGIN-LIVE.md";
const CONCURRENCY = 8;
const MIN_PASSWORD = 8;
const RESET = process.argv.includes("--reset");
const ADD_MISSING = process.argv.includes("--add-missing");
/** Password variable for appended tenant logins: the one the demo seeds (provision-demo, seed-industries) use. */
const DEFAULT_PASSWORD_ENV = "N_DEFAULT_PASSWORD";
const ENV_NAME = /^[A-Z][A-Z0-9_]{3,}$/;
const EMAIL = /^[^\s@|]+@[^\s@|]+\.[^\s@|]+$/;

type Row = { line: number; email: string; cellValue: string; note: string; defined: string | null };
type Outcome = { status: "PASS" | "FAIL"; password: string | null; detail: string };

function fingerprint(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return createHash("sha256").update(`${parsed.hostname.split(".")[0].replace(/-pooler$/, "")}|${parsed.pathname}`).digest("hex");
  } catch {
    return null;
  }
}

/** Password cell → defined value (literal or env value) and any trailing "(…)" note, kept as written. */
function parsePasswordCell(cell: string): { value: string; note: string; defined: string | null } {
  const match = /^(.*?)(\s*\(.*\))?$/.exec(cell.trim());
  const value = (match?.[1] ?? "").trim();
  const note = match?.[2] ?? "";
  if (value === "" || value === "—" || value === "-") return { value, note, defined: null };
  if (ENV_NAME.test(value)) return { value, note, defined: process.env[value] ?? null };
  return { value, note, defined: value };
}

async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }));
  return results;
}

async function main(): Promise<void> {
  const appUrl = process.env.DATABASE_URL;
  const ownerUrl = process.env.MIGRATION_DATABASE_URL;
  if (!appUrl) throw new Error("DATABASE_URL is not set in .env.local.");
  if (RESET && (!ownerUrl || fingerprint(ownerUrl) !== fingerprint(appUrl))) {
    throw new Error("--reset needs MIGRATION_DATABASE_URL pointing at the same database as DATABASE_URL, or the app would not see the new passwords.");
  }

  const lines = readFileSync(LIVE_DOC, "utf8").split("\n");
  const header = lines.findIndex((line) => line.startsWith("|") && line.includes("Email") && line.includes("Password"));
  if (header < 0) throw new Error(`${LIVE_DOC}: account table not found.`);
  const columns = lines[header].split("|").map((cell) => cell.trim());
  const col = (name: string) => columns.findIndex((cell) => cell.startsWith(name));
  const emailCol = col("Email");
  const passwordCol = col("Password");
  const statusCol = col("Status");
  const checkCol = col("Sign-in check");
  if ([emailCol, passwordCol, statusCol, checkCol].some((index) => index < 0)) throw new Error(`${LIVE_DOC}: expected Email, Password, Status and Sign-in check columns.`);

  const pool = new Pool({ connectionString: RESET ? ownerUrl : appUrl, max: 4 });
  pool.on("error", () => undefined);
  try {
    if (ADD_MISSING) await appendMissing(pool, lines, header, columns, emailCol);
    await run(pool, lines, header, { emailCol, passwordCol, statusCol, checkCol });
  } finally {
    await pool.end();
  }
}

type Columns = { emailCol: number; passwordCol: number; statusCol: number; checkCol: number };

/** Appends one row per database login the file does not list; the password cell names DEFAULT_PASSWORD_ENV. */
async function appendMissing(pool: Pool, lines: string[], header: number, columns: string[], emailCol: number): Promise<void> {
  const listed = new Set<string>();
  let end = header + 2;
  for (let index = header + 2; index < lines.length; index += 1) {
    if (!lines[index].startsWith("|")) continue;
    const email = (lines[index].split("|")[emailCol] ?? "").trim().toLowerCase();
    if (!email.includes("@")) continue;
    listed.add(email);
    end = index + 1;
  }
  const missing = (await pool.query<{ email: string; name: string; company: string; role: string }>(`
    select lower(u.email) as email, coalesce(nullif(u.name, ''), split_part(u.email, '@', 1)) as name,
           coalesce(string_agg(distinct t.name, ', '), 'Platform') as company,
           coalesce(string_agg(distinct r.name, ', '), string_agg(distinct m.role, ', '), 'Member') as role
      from "user" u
      join account a on a.user_id = u.id and a.provider_id = 'credential'
      left join memberships m on m.user_id = u.id and m.status = 'active'
      left join tenants t on t.id = m.tenant_id
      left join membership_roles mr on mr.membership_id = m.id and mr.revoked_at is null
      left join roles r on r.id = mr.role_id
     group by u.email, u.name
     order by 3, 4, 1`)).rows.filter((user) => !listed.has(user.email));
  let nextOffset = 0;
  const value: Record<string, (user: (typeof missing)[number]) => string> = {
    "Sr. No.": () => String(listed.size + 1 + nextOffset++), Company: (user) => user.company, Domain: (user) => user.email.split("@")[1] ?? "—", Industry: () => "—", Role: (user) => user.role,
    "User name": (user) => user.name, Email: (user) => user.email, Password: () => DEFAULT_PASSWORD_ENV,
    "Lands on": () => "Workspace (/workspace)", Status: () => "—", "Sign-in check": () => "not checked", Remark: () => "Added from the database; write who may use this login.",
  };
  const added = missing.map((user) => `| ${columns.slice(1, -1).map((name) => (value[name] ?? (() => "—"))(user)).join(" | ")} |`);
  lines.splice(end, 0, ...added);
  console.info(`Appended ${added.length} database login(s) the file did not list (password variable ${DEFAULT_PASSWORD_ENV}).`);
}

async function run(pool: Pool, lines: string[], header: number, { emailCol, passwordCol, statusCol, checkCol }: Columns): Promise<void> {
  const rows: Row[] = [];
  for (let index = header + 2; index < lines.length; index += 1) {
    if (!lines[index].startsWith("|")) continue;
    const cells = lines[index].split("|").map((cell) => cell.trim());
    const email = (cells[emailCol] ?? "").toLowerCase();
    if (!EMAIL.test(email)) continue;
    const { value, note, defined } = parsePasswordCell(cells[passwordCol] ?? "");
    rows.push({ line: index, email, cellValue: value, note, defined });
  }
  const candidatesByEmail = new Map<string, string[]>();
  for (const row of rows) {
    const list = candidatesByEmail.get(row.email) ?? [];
    if (row.defined && !list.includes(row.defined)) list.push(row.defined);
    candidatesByEmail.set(row.email, list);
  }

  {
    const stored = (await pool.query<{ id: string; email: string; hash: string | null }>(`
      select u.id, lower(u.email) as email, a.password as hash
        from "user" u
        left join account a on a.user_id = u.id and a.provider_id = 'credential'`)).rows;
    const userByEmail = new Map(stored.map((user) => [user.email, user]));

    const emails = [...candidatesByEmail.keys()];
    const outcomes = await mapLimit(emails, CONCURRENCY, async (email): Promise<[string, Outcome]> => {
      const user = userByEmail.get(email);
      const candidates = candidatesByEmail.get(email) ?? [];
      if (!user) return [email, { status: "FAIL", password: null, detail: "NO_USER_IN_DATABASE" }];
      if (candidates.length === 0) return [email, { status: "FAIL", password: null, detail: "PASSWORD_NOT_DEFINED" }];
      if (user.hash) {
        for (const candidate of candidates) {
          if (await verifyPassword({ hash: user.hash, password: candidate }).catch(() => false)) {
            return [email, { status: "PASS", password: candidate, detail: "" }];
          }
        }
      }
      if (!RESET) return [email, { status: "FAIL", password: null, detail: user.hash ? "WRONG_PASSWORD" : "NO_PASSWORD_SET" }];
      // The row's own defined password (first listed for this email) becomes the account's password.
      const target = candidates[0];
      if (target.length < MIN_PASSWORD) return [email, { status: "FAIL", password: null, detail: "DEFINED_PASSWORD_TOO_SHORT" }];
      const hash = await hashPassword(target);
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(
          `insert into account (id, account_id, provider_id, user_id, password)
           values ($1, $2, 'credential', $2, $3)
           on conflict (provider_id, account_id) do update set password = excluded.password, updated_at = now()`,
          [randomUUID(), user.id, hash],
        );
        await client.query("delete from session where user_id = $1", [user.id]);
        await client.query(
          "insert into auth_security_events (target_user_id, event_type, metadata) values ($1, 'admin_password_set', $2::jsonb)",
          [user.id, JSON.stringify({ delivery: "operator", sessionsRevoked: true, source: "sync-live-logins" })],
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        return [email, { status: "FAIL", password: null, detail: `RESET_FAILED_${error instanceof Error && "code" in error ? String((error as { code: unknown }).code) : "DB"}` }];
      } finally {
        client.release();
      }
      const check = (await pool.query<{ hash: string | null }>(
        `select password as hash from account where user_id = $1 and provider_id = 'credential' limit 1`, [user.id])).rows[0]?.hash;
      const verified = check ? await verifyPassword({ hash: check, password: target }) : false;
      return [email, verified ? { status: "PASS", password: target, detail: "reset" } : { status: "FAIL", password: null, detail: "RESET_NOT_VERIFIED" }];
    });
    const outcomeByEmail = new Map(outcomes);

    const stamp = new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short" }).format(new Date());
    for (const row of rows) {
      const outcome = outcomeByEmail.get(row.email);
      if (!outcome) continue;
      const cells = lines[row.line].split("|");
      const set = (index: number, value: string) => { cells[index] = ` ${value} `; };
      if (outcome.password) set(passwordCol, `${outcome.password}${row.note}`);
      set(statusCol, outcome.status);
      set(checkCol, outcome.status === "PASS" ? `${stamp}${outcome.detail ? ` (${outcome.detail})` : ""}` : `${stamp} ${outcome.detail}`);
      lines[row.line] = cells.join("|");
    }
    const temp = `${LIVE_DOC}.tmp`;
    writeFileSync(temp, lines.join("\n"), { mode: 0o600 });
    renameSync(temp, LIVE_DOC);
    chmodSync(LIVE_DOC, 0o600);

    const listed = new Set(emails);
    const unlisted = stored.filter((user) => !listed.has(user.email) && user.hash);
    const pass = outcomes.filter(([, o]) => o.status === "PASS").length;
    const resets = outcomes.filter(([, o]) => o.detail === "reset").length;
    for (const [email, outcome] of outcomes) console.info(`${outcome.status}  ${email.padEnd(40)} ${outcome.detail}`);
    console.info(`\n${pass} of ${emails.length} accounts PASS (${resets} reset${!RESET && pass < emails.length ? "; run with --reset to fix the rest" : ""}). ${LIVE_DOC} updated (owner-only).`);
    if (unlisted.length > 0) {
      console.info(`${unlisted.length} database login(s) are not in ${LIVE_DOC}, so no password is defined for them (left unchanged):`);
      for (const user of unlisted) console.info(`  ${user.email}`);
    }
    if (pass < emails.length) process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "sync-live-logins failed");
  process.exit(1);
});
