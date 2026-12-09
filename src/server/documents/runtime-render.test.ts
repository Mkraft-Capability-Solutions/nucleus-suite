import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyIdentity } from "@/lib/documents/company-header";
import type { Access } from "@/server/platform/access";

const mocks = vi.hoisted(() => ({ tenantTx: vi.fn(), loadCompanyIdentity: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: () => null }));
vi.mock("@/server/letters/service", () => ({ renderEmployeeLetterPdf: vi.fn() }));
vi.mock("@/server/documents/company-identity", () => ({ loadCompanyIdentity: mocks.loadCompanyIdentity }));
vi.mock("@/server/platform/access", () => ({ tenantTx: mocks.tenantTx }));

const { recordFileName, renderDocumentRecord, runtimeKind } = await import("./runtime-render");

beforeEach(() => {
  mocks.tenantTx.mockReset(); mocks.loadCompanyIdentity.mockReset();
  mocks.loadCompanyIdentity.mockResolvedValue(emptyIdentity("Example Industries Pvt. Ltd."));
});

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

describe("document record sheet from the employee record", () => {
  const access = { tenantId: "00000000-0000-4000-8000-000000000001" } as unknown as Access;
  const employee = (patch: Record<string, unknown> = {}) => ({
    id: "00000000-0000-4000-8000-0000000000e1", first_name: "Asha", last_name: "Rao", employee_code: "E1001", designation: "Analyst", department: "Finance", location: "Pune",
    joining_date: "2012-04-04", date_of_birth: null, nationality: "IN", work_email: null, legal_entity_id: null, employer: "Example Industries Pvt. Ltd.",
    metadata: { education: [{ degree: "BCom", institute: "Example College" }, { degree: "MBA", institute: "Example Institute of Management", isHighest: true }] }, mobile: null, personal_email: null,
    pan_number: "ABCDE1234F", aadhaar_last4: "4417", passport_number_last4: "7890", visa_number_last4: null, work_permit_number: null,
    passport_issue_date: "2019-03-03", passport_expiry_date: "2029-03-02", passport_issuing_country: "IN",
    visa_issue_date: null, visa_expiry_date: null, visa_issuing_country: null, work_permit_expiry_date: null, ...patch,
  });
  const input = (patch: Record<string, unknown> = {}) => ({
    id: "00000000-0000-4000-8000-0000000000d1", title: "PAN card - Asha Rao", type: "PAN card", code: null, employeeId: "00000000-0000-4000-8000-0000000000e1",
    issuedOn: "2012-04-04", expiresOn: null, uploadedAt: "2026-12-09T17:51:14Z", verification: "verified", ...patch,
  });
  const textOf = (bytes: Uint8Array) => Buffer.from(bytes).toString("latin1");

  it("draws_the_record_with_the_identifying_number_masked_to_its_last_four_characters", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[employee()]]);
    const drawn = await renderDocumentRecord(access, input());
    const text = textOf(drawn!.bytes);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    for (const printed of ["Example Industries Pvt. Ltd.", "PAN card - Asha Rao", "Asha Rao", "E1001", "XXXXXX234F", "Verified", "Issued on", "Recorded on"]) expect(text).toContain(printed);
    expect(text).not.toContain("ABCDE1234F");
    // No expiry is on record for this document, so no row is printed for it.
    expect(text).not.toContain("Valid until");
    expect(drawn!.fileName).toBe("PAN-card-Asha-Rao.pdf");
  });

  it("fills_passport_dates_and_issuing_country_from_the_employee_record", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[employee()]]);
    const text = textOf((await renderDocumentRecord(access, input({ title: "Passport - Asha Rao", type: "Passport", issuedOn: null })))!.bytes);
    for (const printed of ["XXXX7890", "Valid until", "Issued by", "India"]) expect(text).toContain(printed);
  });

  it("names_the_institute_for_an_education_record_and_prints_no_number_row", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[employee()]]);
    const text = textOf((await renderDocumentRecord(access, input({ title: "Degree certificate - Asha Rao", type: "Degree certificate", verification: "something-else" })))!.bytes);
    expect(text).toContain("Example Institute of Management");
    expect(text).not.toContain("Document number");
    expect(text).not.toContain("last four characters");
    // A verification value outside the known ones is not printed as if it were a status.
    expect(text).not.toContain("something-else");
    expect(text).not.toMatch(/\((-|N\/A|null|undefined)\) Tj/);
  });

  it("does_not_print_another_documents_number_when_the_type_disagrees_with_the_title", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[employee({ work_permit_number: "WP-2025-889123" })]]);
    const text = textOf((await renderDocumentRecord(access, input({ title: "Warning letter - Asha Rao", type: "Work permit" })))!.bytes);
    expect(text).not.toContain("9123");
    expect(text).not.toContain("Document number");
  });

  it("returns_nothing_when_the_employee_is_not_found", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[]]);
    expect(await renderDocumentRecord(access, input())).toBeNull();
  });

  it("builds_a_plain_file_name_from_the_title", () => {
    expect(recordFileName("Medical fitness certificate – Asha Rao")).toBe("Medical-fitness-certificate-Asha-Rao.pdf");
    expect(recordFileName("  ")).toBe("document-record.pdf");
  });
});
