import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

const mocks = vi.hoisted(() => ({ tenantTx: vi.fn(), renderLibraryDocument: vi.fn(), renderDocumentRecord: vi.fn(), allowed: new Set<string>() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => {
  const sqlClient = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }), { query: (text: string, values: unknown[]) => ({ text, values }) });
  return { sqlClient };
});
vi.mock("@/server/platform/access", () => ({ tenantTx: mocks.tenantTx, uuidOrNull: (value: string | null) => value }));
vi.mock("@/server/identity/authorization", () => ({ authorize: (_: unknown, request: { action: string }) => ({ allowed: mocks.allowed.has(request.action) }) }));
vi.mock("@/server/documents/runtime-render", () => ({ renderLibraryDocument: mocks.renderLibraryDocument, renderDocumentRecord: mocks.renderDocumentRecord }));
vi.mock("@/server/documents/company-identity", () => ({ loadCompanyIdentity: vi.fn() }));
vi.mock("@/server/payroll/components", () => ({ listComponents: vi.fn() }));
vi.mock("@/server/payroll/payslips", () => ({ buildPayslipLines: vi.fn() }));
vi.mock("@/server/storage/usage", () => ({ loadUsage: vi.fn(), usageReport: vi.fn() }));

const library = await import("./library");

const T = "00000000-0000-4000-8000-000000000001";
const D = "00000000-0000-4000-8000-0000000000d1";
const E = "00000000-0000-4000-8000-0000000000e1";
const OTHER = "00000000-0000-4000-8000-0000000000e2";
const access = (employeeId: string | null = null) => ({ tenantId: T, context: { actorUserId: "00000000-0000-4000-8000-0000000000f1", membershipId: "m-1", tenantId: T, employeeId, permissions: [], roles: [] } }) as unknown as Access;
const DRAWN = new Uint8Array(Buffer.from("%PDF-1.4 drawn"));
const UPLOADED = Buffer.from("%PDF-1.7 the file the person uploaded");

type Statement = { text: string; values: unknown[] };

/** One row of the library select, as the database returns it for a record with no stored bytes. */
const row = (patch: Record<string, unknown> = {}) => ({
  id: D, title: "Aadhaar card - Asha Rao", code: null, type: "Aadhaar card", type_id: "00000000-0000-4000-8000-0000000000b1", classification: "identity",
  employee_id: E, employee_code: "E1001", employee_name: "Asha Rao", designation: "Analyst", department: "Finance", company_id: "c1", company: "Example Industries Pvt. Ltd.", former: false,
  stored_mime: null, stored_size: null, stored_file_name: null, has_stored: false, raw_source: "db-sync-05g", has_generated: false, is_letter: false,
  uploaded_at: "2026-12-09 17:51:14+00", uploaded_by: "HR", source: "record", uploaded_by_employee: null, verification: "verified",
  issued_on: "2012-04-04", expires_on: null, is_payslip: false, ...patch,
});

beforeEach(() => {
  mocks.tenantTx.mockReset(); mocks.renderLibraryDocument.mockReset(); mocks.renderDocumentRecord.mockReset(); mocks.allowed.clear();
});

describe("library list", () => {
  it("offers_a_file_for_every_record_the_server_can_draw", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx.mockResolvedValueOnce([[
      row(),
      row({ id: "d2", title: "Offer letter - Asha Rao", raw_source: "demo_seed" }),
      row({ id: "d3", title: "Resume - Asha Rao" }),
      row({ id: "d4", title: "Payslip March 2026", raw_source: "record", source: "system", is_payslip: true }),
    ]]);
    const { documents } = await library.listLibrary(access(), {});
    expect(documents.map((document) => document.hasFile)).toEqual([true, true, true, true]);
    // A drawn file is a PDF; there is no stored size or file name to show, and never a 0.
    for (const document of documents) expect(document).toMatchObject({ mime: "application/pdf", sizeBytes: null, fileName: null });
    expect(documents.map((document) => document.source)).toEqual(["record", "record", "record", "system"]);
  });

  it("describes_an_upload_by_its_stored_file_and_reports_a_missing_one_honestly", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx.mockResolvedValueOnce([[
      row({ id: "u1", title: "Employment agreement - Asha Rao", raw_source: "hr", source: "hr", has_stored: true, stored_mime: "image/png", stored_size: "886137", stored_file_name: "agreement.png" }),
      row({ id: "u2", title: "Resume - Asha Rao", raw_source: "self", source: "self" }),
      row({ id: "p1", title: "Payslip March 2026", raw_source: "demo_seed" }),
    ]]);
    const { documents } = await library.listLibrary(access(), {});
    expect(documents[0]).toMatchObject({ hasFile: true, mime: "image/png", sizeBytes: 886137, fileName: "agreement.png", source: "hr" });
    expect(documents[1]).toMatchObject({ hasFile: false, mime: null, sizeBytes: null, fileName: null, source: "self" });
    // A payslip record with no payroll run behind it is not available, rather than a sheet without pay figures.
    expect(documents[2]).toMatchObject({ hasFile: false, mime: null, isPayslip: false });
  });

  it("describes_an_upload_that_carries_no_source_by_its_stored_file_not_as_a_generated_copy", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx.mockResolvedValueOnce([[
      // Filed through the secure upload: no source on the document, no file name on the version.
      row({ id: "n1", title: "Passport - Asha Rao", raw_source: null, has_stored: true, stored_mime: "application/pdf", stored_size: "3063019", stored_file_name: null }),
      row({ id: "n2", title: "Taxi receipt", raw_source: null, has_stored: true, stored_mime: "image/jpeg", stored_size: "48211", stored_file_name: "receipt.jpg" }),
      // No source either, but a record the system holds: it generated a copy of it, or issued it as a letter.
      row({ id: "n3", title: "Passport - Asha Rao", raw_source: null, has_stored: true, has_generated: true, stored_mime: "application/pdf", stored_size: "1500", stored_file_name: "old.pdf" }),
      row({ id: "n4", title: "Offer letter - Asha Rao", raw_source: null, has_stored: true, is_letter: true, stored_mime: "text/plain", stored_size: "900" }),
    ]]);
    const { documents } = await library.listLibrary(access(), {});
    expect(documents[0]).toMatchObject({ hasFile: true, mime: "application/pdf", sizeBytes: 3063019, fileName: "Passport - Asha Rao.pdf" });
    expect(documents[1]).toMatchObject({ hasFile: true, mime: "image/jpeg", sizeBytes: 48211, fileName: "receipt.jpg" });
    expect(documents[2]).toMatchObject({ hasFile: true, mime: "application/pdf", sizeBytes: null, fileName: null });
    expect(documents[3]).toMatchObject({ hasFile: true, mime: "application/pdf", sizeBytes: null, fileName: null });
  });

  it("reads_the_stored_upload_generated_copy_and_payslip_from_the_shared_joins", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx.mockResolvedValueOnce([[]]);
    await library.listLibrary(access(), {});
    const statement = (mocks.tenantTx.mock.calls[0]![1] as Statement[])[0]!;
    expect(statement.text).toContain(") sv on true");
    expect(statement.text).toContain(") gc on true");
    expect(statement.text).toContain(") p on true");
    expect(statement.text).toContain("nullif(d.attributes->>'source', '') as raw_source");
    expect(statement.text).toContain("(d.attributes ? 'letter_id') as is_letter");
    expect(statement.text).not.toContain("as has_file");
  });
});

describe("library file", () => {
  it("draws_a_system_document_that_has_no_stored_bytes_and_audits_the_open", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx.mockResolvedValueOnce([[row()]]).mockResolvedValueOnce([[]]);
    mocks.renderDocumentRecord.mockResolvedValueOnce({ bytes: DRAWN, fileName: "Aadhaar-card-Asha-Rao.pdf" });
    const file = await library.readLibraryFile(access(), D, "download", "r-1");
    expect(file).toEqual({ bytes: DRAWN, mime: "application/pdf", fileName: "Aadhaar-card-Asha-Rao.pdf" });
    const audit = (mocks.tenantTx.mock.calls[1]![1] as Statement[])[0]!;
    expect(audit.text).toContain("insert into audit_events");
    expect(audit.values).toContain("document.download");
    expect(audit.values).toContain(D);
  });

  it("serves_an_uploaded_document_as_stored", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx
      .mockResolvedValueOnce([[row({ title: "Employment agreement - Asha Rao", raw_source: "hr", source: "hr", has_stored: true, stored_mime: "application/pdf", stored_size: "37", stored_file_name: "agreement.pdf" })]])
      .mockResolvedValueOnce([[{ content: UPLOADED.toString("base64"), object_key: null, mime: "application/pdf", file_name: "agreement.pdf", scan: "available" }]])
      .mockResolvedValueOnce([[]]);
    const file = await library.readLibraryFile(access(), D, "view", "r-1");
    expect(Buffer.from(file.bytes).equals(UPLOADED)).toBe(true);
    expect(file.fileName).toBe("agreement.pdf");
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
    expect(mocks.renderLibraryDocument).not.toHaveBeenCalled();
  });

  it("serves_an_upload_that_carries_no_source_as_stored_and_never_a_drawn_sheet", async () => {
    mocks.allowed.add("document.read");
    const upload = row({ title: "Passport - Asha Rao", raw_source: null, has_stored: true, stored_mime: "application/pdf", stored_size: "37", stored_file_name: null });
    mocks.tenantTx
      .mockResolvedValueOnce([[upload]])
      .mockResolvedValueOnce([[{ content: UPLOADED.toString("base64"), object_key: null, mime: "application/pdf", file_name: null, scan: "available" }]])
      .mockResolvedValueOnce([[]]);
    const file = await library.readLibraryFile(access(), D, "download", "r-1");
    expect(Buffer.from(file.bytes).equals(UPLOADED)).toBe(true);
    expect(file).toMatchObject({ mime: "application/pdf", fileName: "Passport - Asha Rao.pdf" });
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
    expect(mocks.renderLibraryDocument).not.toHaveBeenCalled();
    expect((mocks.tenantTx.mock.calls[2]![1] as Statement[])[0]!.text).toContain("insert into audit_events");
  });

  it("holds_an_unscanned_upload_without_a_source_and_writes_no_audit_entry", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx
      .mockResolvedValueOnce([[row({ title: "Passport - Asha Rao", raw_source: null, has_stored: true, stored_mime: "application/pdf", stored_size: "37" })]])
      .mockResolvedValueOnce([[{ content: UPLOADED.toString("base64"), object_key: null, mime: "application/pdf", file_name: null, scan: "pending_scan" }]]);
    await expect(library.readLibraryFile(access(), D, "view", "r-1")).rejects.toMatchObject({ status: 409 });
    expect(mocks.tenantTx).toHaveBeenCalledTimes(2);
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
  });

  it("answers_404_without_an_audit_entry_for_an_upload_with_no_bytes", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx.mockResolvedValueOnce([[row({ raw_source: "self", source: "self" })]]);
    await expect(library.readLibraryFile(access(), D, "view", "r-1")).rejects.toMatchObject({ status: 404 });
    expect(mocks.tenantTx).toHaveBeenCalledTimes(1);
  });

  it("keeps_a_person_with_self_reach_out_of_other_peoples_documents", async () => {
    mocks.allowed.add("document.self.read");
    mocks.tenantTx.mockResolvedValueOnce([[row()]]);
    await expect(library.readLibraryFile(access(OTHER), D, "view", "r-1")).rejects.toMatchObject({ status: 403 });
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
    await expect(library.readLibraryFile(access(), D, "view", "r-1")).rejects.toMatchObject({ status: 403 });
  });

  it("hands_the_vault_the_same_facts_the_library_file_is_produced_from", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[row({ type_id: null, type: "Other" })]]).mockResolvedValueOnce([[]]);
    expect(await library.loadFileSubject(access(), D)).toMatchObject({ id: D, employeeId: E, source: "db-sync-05g", type: null, hasStoredUpload: false, hasGeneratedCopy: false, isIssuedLetter: false, isPayslip: false });
    expect(await library.loadFileSubject(access(), D)).toBeNull();
    mocks.tenantTx.mockResolvedValueOnce([[row({ raw_source: null, has_stored: true, has_generated: true, is_letter: true })]]);
    expect(await library.loadFileSubject(access(), D)).toMatchObject({ source: null, hasStoredUpload: true, hasGeneratedCopy: true, isIssuedLetter: true });
  });
});
