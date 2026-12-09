import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bootstrapPlatformUsers, MASTER_COMPANIES } from "@/server/setup/platform-bootstrap";
import { totpAt, totpStep } from "./crypto";

/**
 * Live SQL tests of the platform role hierarchy (ADR NEW_0018; migrations 0055, 0056, 0057) as `app_runtime`.
 * The actor is proven by a raw session token in app.platform_proof; nothing the caller claims is trusted.
 * Opt-in: TEST_LOCAL_PG_URL = a throwaway LOCAL database migrated with db/migrations, whose role may SET ROLE
 * app_runtime. Non-local hosts are refused. Each test runs in a transaction that is rolled back.
 */
const URL_VALUE = process.env.TEST_LOCAL_PG_URL?.trim() ?? "";
const LOCAL = (() => { try { return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(URL_VALUE).hostname); } catch { return false; } })();
const ENABLED = URL_VALUE !== "" && LOCAL;

let client: Client;
const ids = { owner: randomUUID(), saA: randomUUID(), saB: randomUUID(), plain: randomUUID(), operator: randomUUID(), tenantA: randomUUID(), tenantB: randomUUID(), tenantC: randomUUID() };

const sha = (value: string) => createHash("sha256").update(value).digest();
const TOTP_SECRET = randomBytes(20);
const proofs = { operator: `op-${randomUUID()}`, owner: `ow-${randomUUID()}`, saA: `sa-${randomUUID()}`, saB: `sb-${randomUUID()}`, plainAuth: `pl-${randomUUID()}` };
type Who = keyof typeof proofs | null;
/** Hands the database a proof (raw token); the actor is whatever that proves. */
async function as(who: Who) {
  await client.query("select set_config('app.platform_proof', $1, true)", [who ? proofs[who] : ""]);
}
const count = async (sql: string) => Number((await client.query<{ n: number }>(sql)).rows[0]!.n);

async function seed() {
  await client.query("select set_config('app.platform_admin', 'true', true)");
  for (const [id, label] of [[ids.owner, "owner"], [ids.saA, "sa-a"], [ids.saB, "sa-b"], [ids.plain, "plain"]] as const) {
    await client.query(`insert into "user" (id, name, email, email_verified, status) values ($1, $2, $3, true, 'active')`, [id, label, `${label}-${id}@invalid.example`]);
  }
  await client.query("insert into platform.operators (id, email_hmac, password_hash, totp_secret_enc) values ($1, $2, 'scrypt$x', $3)", [ids.operator, randomBytes(32), randomBytes(40)]);
  await client.query("insert into platform.operator_totp (operator_id, secret) values ($1, $2)", [ids.operator, TOTP_SECRET]);
  await client.query("insert into platform.operator_sessions (token_hash, operator_id, expires_at) values ($1, $2, now() + interval '10 minutes')", [sha(proofs.operator), ids.operator]);
  await client.query("insert into platform.role_grants (user_id, role_code) values ($1, 'platform_owner'), ($2, 'super_admin'), ($3, 'super_admin')", [ids.owner, ids.saA, ids.saB]);
  for (const [who, userId] of [["owner", ids.owner], ["saA", ids.saA], ["saB", ids.saB]] as const) {
    const sessionId = randomUUID();
    await client.query("insert into session (id, token, user_id, expires_at) values ($1, $2, $3, now() + interval '1 hour')", [sessionId, `auth-${proofs[who]}`, userId]);
    await client.query("insert into platform.principal_mfa (user_id, totp_secret, confirmed_at) values ($1, $2, now())", [userId, TOTP_SECRET]);
    await client.query("insert into platform.principal_mfa_sessions (token_hash, user_id, auth_session_id, expires_at) values ($1, $2, $3, now() + interval '1 hour')", [sha(proofs[who]), userId, sessionId]);
  }
  for (const [id, slug] of [[ids.tenantA, "a"], [ids.tenantB, "b"], [ids.tenantC, "c"]] as const) {
    await client.query("insert into tenants (id, name, slug) values ($1, $2, $3)", [id, `t-${slug}`, `live-${slug}-${id.slice(0, 8)}`]);
  }
  await client.query("update platform.tenant_ownership set owner_user_id = $1 where tenant_id = $2", [ids.saA, ids.tenantA]);
  await client.query("update platform.tenant_ownership set owner_user_id = $1 where tenant_id = $2", [ids.saB, ids.tenantB]);
  await client.query(`insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail) values
    ('platform_admin', $1, 'platform.database_backup', 'database', 'br-x', '{}'),
    ('super_admin', $2, 'platform.tenant_create', 'tenant', $4, jsonb_build_object('tenantId', $4::text)),
    ('super_admin', $3, 'platform.tenant_create', 'tenant', $5, jsonb_build_object('tenantId', $5::text))`, [ids.operator, ids.saA, ids.saB, ids.tenantA, ids.tenantB]);
}

describe.skipIf(!ENABLED)("platform hierarchy (live SQL, app_runtime)", () => {
  beforeAll(async () => { client = new Client({ connectionString: URL_VALUE }); await client.connect(); });
  afterAll(async () => { await client?.end(); });

  async function inTx(work: () => Promise<void>) {
    await client.query("begin");
    try {
      await seed();
      await client.query("set local role app_runtime");
      await work();
    } finally {
      await client.query("rollback");
    }
  }

  it("app_runtime has no direct access to grants, ownership or audit rows", async () => {
    await inTx(async () => {
      for (const table of ["platform.role_grants", "platform.tenant_ownership", "platform.audit_events"]) {
        await client.query("savepoint s");
        await expect(client.query(`select count(*) from ${table}`)).rejects.toMatchObject({ code: "42501" });
        await client.query("rollback to savepoint s");
      }
    });
  });

  it("scope isolation: super admin A sees only its tenant, itself and its audit rows, counts included", async () => {
    await inTx(async () => {
      await as("saA");
      expect(await count("select count(*)::int n from platform.v_tenant_ownership")).toBe(1);
      expect((await client.query("select platform.tenant_in_scope($1) ok", [ids.tenantB])).rows[0].ok).toBe(false);
      expect((await client.query("select user_id from platform.v_role_grants")).rows.map((r) => r.user_id)).toEqual([ids.saA]);
      expect(await count("select count(*)::int n from platform.v_audit_events where actor_ref <> '' and (actor_ref = '" + ids.saB + "' or actor_kind = 'platform_admin')")).toBe(0);
      expect((await client.query("select platform.principal_hidden($1) h", [ids.saB])).rows[0].h).toBe(true);
    });
  });

  it("a forged actor claim proves nothing", async () => {
    await inTx(async () => {
      // The 0055-era claim settings are ignored; an unknown token proves nothing.
      await client.query("select set_config('app.platform_actor_kind', 'platform_admin', true), set_config('app.platform_actor_ref', $1, true)", [ids.operator]);
      await client.query("select set_config('app.platform_proof', $1, true)", [`forged-${randomUUID()}`]);
      expect(await count("select count(*)::int n from platform.v_tenant_ownership")).toBe(0);
      expect(await count("select count(*)::int n from platform.v_role_grants")).toBe(0);
      expect((await client.query("select platform.verified_actor_kind() k")).rows[0].k).toBeNull();
      // The script actor exists only on owner-role sessions, never on app_runtime.
      await as(null);
      await client.query("select set_config('app.platform_script', 'forged-script', true)");
      expect((await client.query("select platform.verified_actor_kind() k")).rows[0].k).toBeNull();
    });
  });

  it("the platform owner sees every tenant and grant but never the supreme admin's audit rows (D7)", async () => {
    await inTx(async () => {
      await as("owner");
      expect(await count(`select count(*)::int n from platform.v_tenant_ownership where tenant_id in ('${ids.tenantA}','${ids.tenantB}','${ids.tenantC}')`)).toBe(3);
      expect(await count("select count(*)::int n from platform.v_audit_events where actor_kind = 'platform_admin'")).toBe(0);
      await as("operator");
      expect(await count("select count(*)::int n from platform.v_audit_events where actor_kind = 'platform_admin'")).toBeGreaterThan(0);
    });
  });

  it("no privilege escalation through the grant functions", async () => {
    await inTx(async () => {
      const attempt = async (sql: string, values: unknown[]) => {
        await client.query("savepoint g");
        const result = await client.query(sql, values).then(() => "ok", (error: { message: string }) => error.message);
        await client.query("rollback to savepoint g");
        return result;
      };
      await as("saA");
      expect(await attempt("select platform.grant_role($1, 'super_admin', 'k1', 'f')", [ids.plain])).toBe("FORBIDDEN");
      expect(await attempt("select platform.assign_tenant_owner($1, $2, 'k2', 'f')", [ids.tenantB, ids.saA])).toBe("FORBIDDEN");
      await as("owner");
      expect(await attempt("select platform.grant_role($1, 'platform_owner', 'k3', 'f')", [ids.plain])).toBe("FORBIDDEN");
      expect(await attempt("select platform.revoke_role($1, 'platform_owner', false, null, 'k4', 'f')", [ids.owner])).toBe("FORBIDDEN");
      expect(await attempt("select platform.grant_role($1, 'super_admin', 'k4b', 'f')", [ids.owner])).toBe("SELF_GRANT");
      expect(await attempt("select platform.revoke_role($1, 'super_admin', false, null, 'k5', 'f')", [ids.saA])).toBe("OWNS_TENANTS");
      expect(await attempt("select platform.grant_role($1, 'super_admin', 'k6', 'f')", [ids.plain])).toBe("ok");
      await as("operator");
      expect(await attempt("select platform.revoke_role($1, 'platform_owner', false, null, 'k7', 'f')", [ids.owner])).toBe("LAST_OWNER");
      expect(await attempt("select platform.grant_role($1, 'platform_owner', 'k8', 'f')", [ids.plain])).toBe("ok");
    });
  });

  it("app_runtime cannot forge a session, an MFA session or an audit row", async () => {
    await inTx(async () => {
      const denied = async (sql: string, values: unknown[]) => {
        await client.query("savepoint f");
        const result = await client.query(sql, values).then(() => "ok", (error: { code?: string; message: string }) => error.code === "42501" ? "denied" : error.message);
        await client.query("rollback to savepoint f");
        return result;
      };
      expect(await denied("insert into platform.operator_sessions (token_hash, operator_id, expires_at) values ($1, $2, now() + interval '5 minutes')", [sha("x"), ids.operator])).toBe("denied");
      expect(await denied("insert into platform.principal_mfa_sessions (token_hash, user_id, auth_session_id, expires_at) values ($1, $2, 's', now() + interval '1 hour')", [sha("y"), ids.saA])).toBe("denied");
      expect(await denied("update platform.principal_mfa set confirmed_at = now() where user_id = $1", [ids.saA])).toBe("denied");
      expect(await denied("insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id) values ('platform_owner', $1, 'platform.x', 'user', 'u')", [ids.owner])).toBe("denied");
      expect(await denied("select secret from platform.operator_totp", [])).toBe("denied");
      expect(await denied("select totp_secret from platform.principal_mfa", [])).toBe("denied");
      await as(null);
      expect(await denied("select platform.append_audit('platform.forged', 'user', 'u', null, '{}', 'key-x', 'f')", [])).toBe("FORBIDDEN");
      expect(await denied("select platform.operator_step_up('123456')", [])).toBe("FORBIDDEN");
      // The audit row's actor is derived from the proof, not from anything the caller passes.
      await as("saA");
      const id = (await client.query("select platform.append_audit('platform.probe', 'user', 'u', null, '{}', null, null) id")).rows[0].id;
      await client.query("reset role");
      expect((await client.query("select actor_kind, actor_ref from platform.audit_events where id = $1", [id])).rows[0]).toEqual({ actor_kind: "super_admin", actor_ref: ids.saA });
    });
  });

  it("sessions open only with a TOTP code verified in the database", async () => {
    await inTx(async () => {
      const token = `new-${randomUUID()}`;
      const open = async (code: string) => {
        await client.query("savepoint o");
        const result = await client.query("select platform.open_operator_session($1, $2, $3, 10, $4, $5) e", [ids.operator, code, sha(token), randomBytes(32), randomBytes(32)]).then(() => "ok", (error: { message: string }) => error.message);
        await client.query(result === "ok" ? "release savepoint o" : "rollback to savepoint o");
        return result;
      };
      const now = totpStep(Date.now());
      const wrong = totpAt(TOTP_SECRET, now) === "000000" ? "111111" : "000000";
      expect(await open(wrong)).toBe("BAD_TOTP");
      expect(await open(totpAt(TOTP_SECRET, now))).toBe("ok");
      expect(await open(totpAt(TOTP_SECRET, now))).toBe("BAD_TOTP"); // a code is never accepted twice
      await client.query("select set_config('app.platform_proof', $1, true)", [token]);
      expect((await client.query("select platform.verified_actor_kind() k")).rows[0].k).toBe("platform_admin");
      // D6 for a platform-role user: code checked in the database, session bound to the application session.
      const mfaToken = `mfa-${randomUUID()}`;
      await client.query("reset role");
      await client.query("update platform.principal_mfa set totp_last_step = 0 where user_id = $1", [ids.saB]);
      await client.query("set local role app_runtime");
      expect((await client.query("select platform.mfa_verify($1, $2, $3, 12, 15, 5) e", [`auth-${proofs.saB}`, wrong, sha(mfaToken)])).rows[0].e).toBeNull();
      expect((await client.query("select platform.mfa_verify($1, $2, $3, 12, 15, 5) e", [`auth-${proofs.saB}`, totpAt(TOTP_SECRET, now), sha(mfaToken)])).rows[0].e).not.toBeNull();
      await client.query("select set_config('app.platform_proof', $1, true)", [mfaToken]);
      expect((await client.query("select platform.actor_ref() r")).rows[0].r).toBe(ids.saB);
    });
  });

  it("append-only audit is still enforced", async () => {
    await inTx(async () => {
      await client.query("reset role");
      await client.query("savepoint a");
      await expect(client.query("update platform.audit_events set reason = 'x'")).rejects.toThrow(/append-only/);
      await client.query("rollback to savepoint a");
    });
  });
});

describe.skipIf(!ENABLED)("platform user bootstrap (live SQL)", () => {
  beforeAll(async () => { client = new Client({ connectionString: URL_VALUE }); await client.connect(); });
  afterAll(async () => { await client?.end(); });

  it("creates the master companies, roles and users once; a second run changes nothing", async () => {
    await client.query("begin");
    try {
      const options = { passwordHash: null, isReservedEmail: (email: string) => email.startsWith("auditor@") };
      const first = await bootstrapPlatformUsers(client, options);
      expect(first.companies.map((c) => c.slug)).toEqual(MASTER_COMPANIES.map((c) => c.slug));
      expect(first.warnings).toContain("auditor@nucleus.com: reserved address, skipped");
      const second = await bootstrapPlatformUsers(client, options);
      expect(second.companies.every((c) => !c.created)).toBe(true);
      expect(second.users.every((u) => !u.userCreated && !u.membershipCreated && u.rolesAdded.length === 0)).toBe(true);
      const superadmin = second.users.find((u) => u.email === "superadmin@nucleus.com");
      expect(superadmin?.platformRole).toBe("super_admin");
      const owners = await client.query("select count(*)::int n from memberships m join \"user\" u on u.id = m.user_id join tenants t on t.id = m.tenant_id where t.slug = 'nucleus-hrms' and m.role = 'owner'");
      expect(owners.rows[0].n).toBe(1);
      const roles = await client.query("select array_agg(code order by code) codes from roles r join tenants t on t.id = r.tenant_id where t.slug = 'nucleus-demo' and r.status = 'active'");
      expect(roles.rows[0].codes).toEqual(expect.arrayContaining(["auditor", "employee", "finance-approver", "hr-admin", "hr-manager", "manager", "owner", "payroll-admin"]));
      const owned = await client.query("select count(*)::int n from platform.tenant_ownership o join tenants t on t.id = o.tenant_id where t.slug like 'nucleus-%' and o.owner_user_id is not null");
      expect(owned.rows[0].n).toBe(2);
    } finally {
      await client.query("rollback");
    }
  });
});
