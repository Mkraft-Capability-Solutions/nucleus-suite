import { describe, expect, it } from "vitest";
import { assertRuntimeRole, RuntimeRoleError, runtimeRoleProblems, type RuntimeRoleRow } from "./runtime-role";

const runtime: RuntimeRoleRow = { role_name: "nucleus_app", superuser: false, bypass_rls: false, runtime_member: true };
const owner: RuntimeRoleRow = { role_name: "db_owner", superuser: false, bypass_rls: true, runtime_member: false };

describe("runtime role guard", () => {
  it("accepts an app_runtime member without BYPASSRLS", () => {
    expect(runtimeRoleProblems(runtime)).toEqual([]);
  });

  it("names every reason an owner role would bypass RLS", () => {
    expect(runtimeRoleProblems(owner)).toEqual(['role "db_owner" has BYPASSRLS', 'role "db_owner" is not a member of app_runtime']);
    expect(runtimeRoleProblems({ ...runtime, superuser: true })).toEqual(['role "nucleus_app" is a superuser']);
    expect(runtimeRoleProblems(undefined)).toHaveLength(1);
  });

  it("refuses to start in production with an RLS-bypassing role", async () => {
    await expect(assertRuntimeRole(async () => owner, { NODE_ENV: "production" })).rejects.toBeInstanceOf(RuntimeRoleError);
    await expect(assertRuntimeRole(async () => runtime, { NODE_ENV: "production" })).resolves.toEqual([]);
  });

  it("only reports the problem outside production", async () => {
    await expect(assertRuntimeRole(async () => owner, { NODE_ENV: "development" })).resolves.toHaveLength(2);
    await expect(assertRuntimeRole(async () => owner, { NODE_ENV: "development", VERCEL_ENV: "preview" })).rejects.toBeInstanceOf(RuntimeRoleError);
  });

  it("never includes a connection string in the error", () => {
    expect(new RuntimeRoleError(["x"]).message).not.toMatch(/postgres(ql)?:\/\//);
  });
});
