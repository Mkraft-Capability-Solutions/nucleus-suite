import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformAdmin } from "@/server/platform-admin/access";
import { capabilityScope, type PlatformCapability, type PlatformPrincipalKind } from "@/server/platform-control/policy";
import { HttpError } from "@/server/platform/http";

/** SQL text (placeholders as `?`) and parameters of every statement the handlers send. */
const statements: Array<{ text: string; values: unknown[] }> = [];
let grantResult: Array<{ changed: boolean }> = [{ changed: true }];
let grantError: unknown = null;
let existingUser: Array<{ id: string }> = [];
let scopedTenant: Array<{ id: string }> = [];

vi.mock("@/lib/db", () => {
  const sqlClient = Object.assign(
    (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join("?");
      statements.push({ text, values });
      if (text.includes("grant_role_scoped") || text.includes("revoke_role_reasoned")) {
        if (grantError) return Promise.reject(grantError);
        return Promise.resolve(grantResult);
      }
      if (text.includes("platform.operators")) return Promise.resolve([]);
      if (text.includes('from "user" where lower(email)')) return Promise.resolve(existingUser);
      if (text.includes("platform.tenant_in_scope(id)")) return Promise.resolve(scopedTenant);
      if (text.includes("platform.v_role_grants")) return Promise.resolve([]);
      return Promise.resolve([]);
    },
    { transaction: async (items: unknown[]) => Promise.all(items) },
  );
  return { databaseConfigured: true, sqlClient };
});
vi.mock("better-auth/crypto", () => ({ hashPassword: async () => "scrypt$hashed" }));
vi.mock("@/server/jobs/enqueue", () => ({ enqueueKnowledgeSync: async () => undefined }));
vi.mock("@/server/platform-control/crypto", () => {
  class PlatformSecretsMissing extends Error {}
  return { PlatformSecretsMissing, emailHmac: () => { throw new PlatformSecretsMissing("no secrets in tests"); } };
});

let principal: PlatformAdmin | null = null;
vi.mock("@/server/platform-admin/access", () => ({
  /** The real capability matrix decides; only principal resolution (session, MFA, proof) is replaced. */
  requirePlatformAdmin: async (_request: Request, capability: PlatformCapability) => {
    if (!principal) throw new HttpError({ status: 401, code: "UNAUTHORIZED", message: "Authentication required." });
    if (!capabilityScope(principal.kind, capability)) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This platform action is not available to your role." });
    return principal;
  },
}));

const { GET, POST } = await import("./route");
const { POST: REVOKE } = await import("./[userId]/revoke/route");

const TENANT = "5f0d7a52-6a4b-4e44-9a7f-6b3d2c1e0f11";
const as = (kind: PlatformPrincipalKind): PlatformAdmin => ({ kind, userId: kind === "platform_admin" ? null : `user-${kind}`, operatorId: kind === "platform_admin" ? "op-1" : null, actorRef: `ref-${kind}`, email: null, name: null, proof: `proof-${kind}`, mfa: "verified" });
const body = { email: "New.Admin@Example.test", name: "New Admin", tenantId: TENANT, reason: "Runs onboarding for this company" };
const post = (payload: unknown, key: string | null = "key-1") =>
  new Request("http://local.test/api/v1/platform/roles/saas-admins", { method: "POST", headers: key ? { "Idempotency-Key": key } : {}, body: JSON.stringify(payload) });
const revoke = (payload: unknown, key = "key-r") =>
  REVOKE(new Request("http://local.test/api/v1/platform/roles/saas-admins/u-9/revoke", { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify(payload) }), { params: Promise.resolve({ userId: "u-9" }) });
const grantCall = () => statements.find((statement) => statement.text.includes("grant_role_scoped"));

beforeEach(() => {
  statements.length = 0;
  grantResult = [{ changed: true }];
  grantError = null;
  existingUser = [];
  scopedTenant = [{ id: TENANT }];
  principal = null;
});

describe("POST /api/v1/platform/roles/saas-admins", () => {
  it.each(["platform_admin", "platform_owner", "super_admin"] as const)("%s can create a SaaS admin", async (kind) => {
    principal = as(kind);
    const response = await POST(post(body));
    expect(response.status).toBe(201);
    const json = (await response.json()) as { data: { changed: boolean; oneTimePassword: string | null; reusedExistingUser: boolean } };
    expect(json.data.changed).toBe(true);
    expect(json.data.reusedExistingUser).toBe(false);
    expect(typeof json.data.oneTimePassword).toBe("string");
    const call = grantCall();
    expect(call?.values.slice(1, 5)).toEqual(["saas_admin", TENANT, body.reason, "key-1"]);
    // The proof precedes the grant in the same transaction: the database derives the actor from it, never the caller.
    expect(statements.some((statement) => statement.text.includes("app.platform_proof") && statement.values[0] === `proof-${kind}`)).toBe(true);
    expect(statements.some((statement) => statement.text.includes('insert into "user"'))).toBe(true);
  });

  it("reuses an existing user and returns no password", async () => {
    principal = as("platform_owner");
    existingUser = [{ id: "u-existing" }];
    const json = (await (await POST(post(body))).json()) as { data: { userId: string; oneTimePassword: string | null; reusedExistingUser: boolean } };
    expect(json.data).toMatchObject({ userId: "u-existing", oneTimePassword: null, reusedExistingUser: true });
    expect(statements.some((statement) => statement.text.includes('insert into "user"'))).toBe(false);
  });

  it("a platform owner may leave the company scope empty (every company)", async () => {
    principal = as("platform_owner");
    const response = await POST(post({ ...body, tenantId: null }));
    expect(response.status).toBe(201);
    expect(grantCall()?.values[2]).toBeNull();
  });

  it("a super admin must name a company scope", async () => {
    principal = as("super_admin");
    const response = await POST(post({ ...body, tenantId: null }));
    expect(response.status).toBe(422);
    expect(grantCall()).toBeUndefined();
  });

  it("a company outside the caller's scope is 404", async () => {
    principal = as("super_admin");
    scopedTenant = [];
    expect((await POST(post(body))).status).toBe(404);
    expect(grantCall()).toBeUndefined();
  });

  it("a SaaS admin cannot create SaaS admins (403) and nobody signed in gets 401", async () => {
    principal = as("saas_admin");
    expect((await POST(post(body))).status).toBe(403);
    principal = null;
    expect((await POST(post(body))).status).toBe(401);
    expect(grantCall()).toBeUndefined();
  });

  it("requires an Idempotency-Key and a reason", async () => {
    principal = as("platform_owner");
    expect((await POST(post(body, null))).status).toBe(400);
    expect((await POST(post({ ...body, reason: "short" }))).status).toBe(400);
  });

  it("maps the database's delegation refusal to Problem Details", async () => {
    principal = as("super_admin");
    grantError = Object.assign(new Error("SCOPE_REQUIRED"), { code: "P0422" });
    const response = await POST(post(body));
    expect(response.status).toBe(422);
  });

  it("an idempotent replay returns 200 without a password", async () => {
    principal = as("platform_owner");
    grantResult = [{ changed: false }];
    const response = await POST(post(body));
    expect(response.status).toBe(200);
    expect(((await response.json()) as { data: { oneTimePassword: string | null } }).data.oneTimePassword).toBeNull();
  });
});

describe("GET and revoke", () => {
  it("lists for a super admin with scopeRequired, and hides the list from a SaaS admin", async () => {
    principal = as("super_admin");
    const json = (await (await GET(new Request("http://local.test/api/v1/platform/roles/saas-admins"))).json()) as { meta: { canManage: boolean; scopeRequired: boolean } };
    expect(json.meta).toMatchObject({ canManage: true, scopeRequired: true });
    principal = as("saas_admin");
    expect((await GET(new Request("http://local.test/api/v1/platform/roles/saas-admins"))).status).toBe(403);
  });

  it("revokes with a reason through the reasoned definer function", async () => {
    principal = as("platform_owner");
    const response = await revoke({ reason: "Contract with the client ended" });
    expect(response.status).toBe(200);
    const call = statements.find((statement) => statement.text.includes("revoke_role_reasoned"));
    expect(call?.values.slice(0, 2)).toEqual(["u-9", "saas_admin"]);
    expect(call?.values.slice(3, 5)).toEqual(["Contract with the client ended", "key-r"]);
  });

  it("a SaaS admin cannot revoke, and a missing reason is 400", async () => {
    principal = as("saas_admin");
    expect((await revoke({ reason: "Contract with the client ended" })).status).toBe(403);
    principal = as("platform_admin");
    expect((await revoke({})).status).toBe(400);
  });
});
