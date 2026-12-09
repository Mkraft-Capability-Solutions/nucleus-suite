import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: () => null }));
vi.mock("@/server/letters/service", () => ({ renderEmployeeLetterPdf: vi.fn() }));
vi.mock("@/server/documents/company-identity", () => ({ loadCompanyIdentity: vi.fn() }));
vi.mock("@/server/platform/access", () => ({ tenantTx: vi.fn() }));

const { runtimeKind } = await import("./runtime-render");

describe("runtime document kind", () => {
  it("maps_library_titles_to_their_template", () => {
    expect(runtimeKind("Offer letter - Asha Rao")).toEqual({ kind: "letter", letterType: "offer" });
    expect(runtimeKind("Appointment letter - Asha Rao")).toEqual({ kind: "letter", letterType: "appointment" });
    expect(runtimeKind("Relieving letter")).toEqual({ kind: "letter", letterType: "relieving" });
    expect(runtimeKind("Policy acknowledgement - Asha Rao")).toEqual({ kind: "acknowledgement" });
    expect(runtimeKind("Resume - Asha Rao")).toEqual({ kind: "resume" });
  });

  it("leaves_uploaded_records_to_their_stored_file", () => {
    expect(runtimeKind("Passport scan")).toBeNull();
    expect(runtimeKind("Medical certificate")).toBeNull();
  });
});
