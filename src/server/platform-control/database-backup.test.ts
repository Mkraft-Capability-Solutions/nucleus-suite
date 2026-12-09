import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ databaseConfigured: true, sqlClient: Object.assign(() => [], { transaction: async () => [] }) }));

const { createBackup, listBackups, restoreBackup } = await import("./database-backup");
type Admin = Parameters<typeof listBackups>[0];

const supreme: Admin = { kind: "platform_admin", userId: null, operatorId: "op-1", actorRef: "op-1", email: null, name: null, mfa: "verified" };
const owner: Admin = { kind: "platform_owner", userId: "u-owner", operatorId: null, actorRef: "u-owner", email: "o@x.test", name: "O", mfa: "verified" };
const superAdmin: Admin = { ...owner, kind: "super_admin", userId: "u-sa", actorRef: "u-sa" };

const BRANCHES = [
  { id: "br-main-1", name: "main", created_at: "2026-11-01T00:00:00Z", default: true },
  { id: "br-backup-1", name: "backup-20261128-010000", created_at: "2026-11-28T01:00:00Z", parent_id: "br-main-1" },
  { id: "br-dev-1", name: "dev", created_at: "2026-11-02T00:00:00Z", parent_id: "br-main-1" },
];

function harness() {
  const calls: Array<{ url: string; method: string; body: unknown }> = [];
  const audit = vi.fn(async () => undefined);
  const verifyStepUp = vi.fn(async () => undefined);
  const priorFingerprint = vi.fn(async (): Promise<string | null> => null);
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: String(url), method, body: init?.body ? JSON.parse(String(init.body)) : null });
    if (method === "GET") return new Response(JSON.stringify({ branches: BRANCHES }), { status: 200 });
    if (String(url).endsWith("/branches")) return new Response(JSON.stringify({ branch: { id: "br-new", name: "backup-x", created_at: "2026-11-29T00:00:00Z", parent_id: "br-main-1" } }), { status: 201 });
    return new Response("{}", { status: 200 });
  });
  const deps = { fetch: fetchMock as unknown as typeof fetch, env: { NEON_API_KEY: "test-key", NEON_PROJECT_ID: "proj-test" } as unknown as NodeJS.ProcessEnv, now: () => new Date("2026-11-29T10:20:30Z"), verifyStepUp, priorFingerprint, audit };
  return { deps, calls, audit, verifyStepUp, priorFingerprint };
}

let h = harness();
beforeEach(() => { h = harness(); });

describe("database backup / restore permission gate", () => {
  it("every role except the supreme admin gets 404 and the Neon API is never called", async () => {
    for (const admin of [owner, superAdmin]) {
      await expect(listBackups(admin, h.deps)).rejects.toMatchObject({ status: 404 });
      await expect(createBackup(admin, {}, "k1", h.deps)).rejects.toMatchObject({ status: 404 });
      await expect(restoreBackup(admin, { backupBranchId: "br-backup-1", confirm: "backup-20261128-010000", totp: "123456" }, "k2", h.deps)).rejects.toMatchObject({ status: 404 });
    }
    expect(h.calls).toHaveLength(0);
  });
  it("503 when the server-only Neon configuration is missing", async () => {
    await expect(listBackups(supreme, { ...h.deps, env: {} as unknown as NodeJS.ProcessEnv })).rejects.toMatchObject({ status: 503 });
  });
});

describe("supreme admin", () => {
  it("lists only backup branches, newest first, with the API key as a bearer header", async () => {
    const result = await listBackups(supreme, h.deps);
    expect(result.map((b) => b.id)).toEqual(["br-backup-1"]);
    expect(h.deps.fetch).toHaveBeenCalledWith(expect.stringContaining("/projects/proj-test/branches"), expect.objectContaining({ headers: expect.objectContaining({ authorization: "Bearer test-key" }) }));
  });
  it("creates a backup branch of the default branch and audits it with the Idempotency-Key", async () => {
    const result = await createBackup(supreme, { label: "pre-upgrade" }, "key-1", h.deps);
    expect(result.replayed).toBe(false);
    const post = h.calls.find((c) => c.method === "POST");
    expect(post?.body).toEqual({ branch: { parent_id: "br-main-1", name: "backup-20261129-102030-pre-upgrade" } });
    expect(h.audit).toHaveBeenNthCalledWith(1, supreme, "platform.database_backup_requested", "br-main-1", expect.any(Object), "key-1", expect.any(String));
    expect(h.audit).toHaveBeenNthCalledWith(2, supreme, "platform.database_backup", "br-new", expect.any(Object), null, null);
  });
  it("a replayed Idempotency-Key does not create a second backup", async () => {
    await createBackup(supreme, {}, "key-1", h.deps);
    const fingerprint = (h.audit.mock.calls[0] as unknown[])[5] as string;
    h.priorFingerprint.mockResolvedValue(fingerprint);
    const before = h.calls.length;
    await expect(createBackup(supreme, {}, "key-1", h.deps)).resolves.toMatchObject({ replayed: true });
    expect(h.calls.length).toBe(before);
    h.priorFingerprint.mockResolvedValue("different");
    await expect(createBackup(supreme, {}, "key-1", h.deps)).rejects.toMatchObject({ status: 409 });
  });
  it("a concurrent duplicate (unique Idempotency-Key) is 409 and never reaches the provider", async () => {
    h.audit.mockRejectedValueOnce(Object.assign(new Error("dup"), { code: "23505" }));
    await expect(createBackup(supreme, {}, "key-dup", h.deps)).rejects.toMatchObject({ status: 409 });
    expect(h.calls.some((c) => c.method === "POST")).toBe(false);
  });
  it("restore requires the typed backup name and a fresh TOTP code before calling Neon", async () => {
    await expect(restoreBackup(supreme, { backupBranchId: "br-backup-1", confirm: "wrong", totp: "123456" }, "k", h.deps)).rejects.toMatchObject({ status: 422 });
    expect(h.verifyStepUp).not.toHaveBeenCalled();
    h.verifyStepUp.mockRejectedValueOnce(Object.assign(new Error("bad"), { status: 401 }));
    await expect(restoreBackup(supreme, { backupBranchId: "br-backup-1", confirm: "backup-20261128-010000", totp: "000000" }, "k", h.deps)).rejects.toMatchObject({ status: 401 });
    expect(h.calls.some((c) => c.url.endsWith("/restore"))).toBe(false);
  });
  it("restores the default branch, preserving the current state, and audits intent and completion", async () => {
    const result = await restoreBackup(supreme, { backupBranchId: "br-backup-1", confirm: "backup-20261128-010000", totp: "123456" }, "k-restore", h.deps);
    expect(h.verifyStepUp).toHaveBeenCalledWith(supreme, "123456");
    const restore = h.calls.find((c) => c.url.endsWith("/branches/br-main-1/restore"));
    expect(restore?.body).toEqual({ source_branch_id: "br-backup-1", preserve_under_name: "pre-restore-20261129-102030" });
    expect(h.audit.mock.calls.map((c) => (c as unknown[])[1])).toEqual(["platform.database_restore_requested", "platform.database_restore"]);
    expect(result).toMatchObject({ replayed: false, preservedAs: "pre-restore-20261129-102030", auditRecorded: true });
  });
  it("refuses a branch that is not a backup (404)", async () => {
    await expect(restoreBackup(supreme, { backupBranchId: "br-dev-1", confirm: "dev", totp: "123456" }, "k", h.deps)).rejects.toMatchObject({ status: 404 });
  });
});
