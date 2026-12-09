import { beforeEach, describe, expect, it, vi } from "vitest";

const sql = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: sql }));

import { personaOptions, personaUser, VIEW_AS_COOKIE, viewAsTarget } from "@/server/identity/view-as";

const TARGET = "0d5c7a52-1b7e-4c38-9a2f-3c1f7f2b9e11";
const headers = (cookie: string) => new Headers({ cookie });

describe("demo view-as", () => {
  beforeEach(() => sql.mockReset());

  it("reads_a_well_formed_target_from_its_cookie_only", () => {
    expect(viewAsTarget(headers(`a=1; ${VIEW_AS_COOKIE}=${TARGET}; b=2`))).toBe(TARGET);
    expect(viewAsTarget(headers(`x${VIEW_AS_COOKIE}=${TARGET}`))).toBeNull();
    expect(viewAsTarget(headers(""))).toBeNull();
  });

  it("ignores_a_malformed_or_injected_cookie_value", () => {
    expect(viewAsTarget(headers(`${VIEW_AS_COOKIE}=not-a-uuid`))).toBeNull();
    expect(viewAsTarget(headers(`${VIEW_AS_COOKIE}=${encodeURIComponent(`${TARGET}' or 1=1`)}`))).toBeNull();
  });

  it("returns_no_persona_when_the_database_refuses", async () => {
    sql.mockResolvedValueOnce([]);
    await expect(personaUser("user-real", TARGET)).resolves.toBeNull();
  });

  it("returns_the_persona_the_database_allows", async () => {
    sql.mockResolvedValueOnce([{ user_id: "user-target", tenant_id: "tenant-a" }]);
    await expect(personaUser("user-real", TARGET)).resolves.toEqual({ userId: "user-target", tenantId: "tenant-a" });
  });

  it("maps_options_and_treats_missing_roles_as_empty", async () => {
    sql.mockResolvedValueOnce([
      { membership_id: "m1", user_name: "Demo", user_email: "demo@example.test", role_names: ["HR Manager"], is_self: true },
      { membership_id: "m2", user_name: "Asha", user_email: "asha@example.test", role_names: null, is_self: false },
    ]);
    await expect(personaOptions("user-real", "tenant-a")).resolves.toEqual([
      { membershipId: "m1", name: "Demo", email: "demo@example.test", roles: ["HR Manager"], self: true },
      { membershipId: "m2", name: "Asha", email: "asha@example.test", roles: [], self: false },
    ]);
  });
});
