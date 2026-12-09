import { describe, expect, it } from "vitest";
import { lastTenantFor, lastTenantValue } from "./active-tenant";

const USER = "user_abc.123";
const TENANT = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("last-used tenant cookie", () => {
  it("round-trips the tenant for the same user", () => {
    expect(lastTenantFor(lastTenantValue(USER, TENANT), USER)).toBe(TENANT);
    expect(lastTenantFor(encodeURIComponent(lastTenantValue(USER, TENANT)), USER)).toBe(TENANT);
  });

  it("ignores a value written for another user", () => {
    expect(lastTenantFor(lastTenantValue("someone-else", TENANT), USER)).toBeNull();
  });

  it("ignores absent or malformed values", () => {
    expect(lastTenantFor(null, USER)).toBeNull();
    expect(lastTenantFor("", USER)).toBeNull();
    expect(lastTenantFor(TENANT, USER)).toBeNull();
    expect(lastTenantFor(`${USER}.not-a-uuid`, USER)).toBeNull();
  });
});
