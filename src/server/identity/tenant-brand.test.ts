import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: () => null }));
vi.mock("@/server/platform/access", () => ({ tenantTx: vi.fn() }));
const { brandFrom, safeLogoUrl } = await import("@/server/identity/tenant-brand");

describe("tenant brand", () => {
  it("accepts same-origin image paths and https URLs only", () => {
    expect(safeLogoUrl("/images/mkraft-logo-orange.png")).toBe("/images/mkraft-logo-orange.png");
    expect(safeLogoUrl("https://cdn.example.com/logo.svg")).toBe("https://cdn.example.com/logo.svg");
    expect(safeLogoUrl("javascript:alert(1)")).toBeNull();
    expect(safeLogoUrl("http://insecure.example.com/logo.png")).toBeNull();
    expect(safeLogoUrl("/images/../secret.png")).toBeNull();
  });

  it("reads branding from tenant settings and ignores anything else", () => {
    expect(brandFrom({ branding: { displayName: " MKraft ", logoLight: "/images/a.png", logoDark: "data:x" } })).toEqual({ displayName: "MKraft", logoLight: "/images/a.png", logoDark: null });
    expect(brandFrom(null)).toEqual({ displayName: null, logoLight: null, logoDark: null });
  });
});
