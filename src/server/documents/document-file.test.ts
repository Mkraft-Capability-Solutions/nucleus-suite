import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

const mocks = vi.hoisted(() => ({ tenantTx: vi.fn(), renderLibraryDocument: vi.fn(), renderDocumentRecord: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => {
  const sqlClient = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }), { query: (text: string, values: unknown[]) => ({ text, values }) });
  return { sqlClient };
});
vi.mock("@/server/platform/access", () => ({ tenantTx: mocks.tenantTx }));
vi.mock("@/server/documents/runtime-render", () => ({ renderLibraryDocument: mocks.renderLibraryDocument, renderDocumentRecord: mocks.renderDocumentRecord }));
vi.mock("@/server/documents/company-identity", () => ({ loadCompanyIdentity: vi.fn() }));
vi.mock("@/server/payroll/components", () => ({ listComponents: vi.fn() }));
vi.mock("@/server/payroll/payslips", () => ({ buildPayslipLines: vi.fn() }));

const { GENERATED_COPY_LATERAL, ISSUED_LETTER_COLUMN, PAYSLIP_LATERAL, SOURCE_COLUMN, STORED_UPLOAD_LATERAL, generatedCopyCondition, produceDocumentFile, storedUploadCondition } = await import("./document-file");
type FileSubject = import("./document-file").FileSubject;

const T = "00000000-0000-4000-8000-000000000001";
const D = "00000000-0000-4000-8000-0000000000d1";
const E = "00000000-0000-4000-8000-0000000000e1";
const access = { tenantId: T, context: { tenantId: T } } as unknown as Access;
const DRAWN = new Uint8Array(Buffer.from("%PDF-1.4 drawn"));
const UPLOADED = Buffer.from("%PDF-1.7 the file the person uploaded");

const subject = (patch: Partial<FileSubject> = {}): FileSubject => ({
  id: D, title: "Passport - Asha Rao", code: "P1234567", type: "Passport", source: "db-sync-05g",
  employeeId: E, employeeCode: "E1001", employeeName: "Asha Rao", designation: "Analyst", department: "Finance",
  issuedOn: "2019-03-03", expiresOn: "2029-03-02", uploadedAt: "2026-12-09T17:51:14Z", verification: "verified",
  isPayslip: false, hasStoredUpload: false, hasGeneratedCopy: false, isIssuedLetter: false, ...patch,
});

beforeEach(() => {
  mocks.tenantTx.mockReset(); mocks.renderLibraryDocument.mockReset(); mocks.renderDocumentRecord.mockReset();
});

describe("document file", () => {
  it("draws_a_system_record_that_has_no_stored_bytes_as_a_record_sheet", async () => {
    mocks.renderDocumentRecord.mockResolvedValueOnce({ bytes: DRAWN, fileName: "Passport-Asha-Rao.pdf" });
    const file = await produceDocumentFile(access, subject());
    expect(file).toEqual({ bytes: DRAWN, mime: "application/pdf", fileName: "Passport-Asha-Rao.pdf" });
    expect(mocks.renderDocumentRecord).toHaveBeenCalledWith(access, expect.objectContaining({ id: D, employeeId: E, type: "Passport", code: "P1234567", expiresOn: "2029-03-02", verification: "verified" }));
    // Nothing is read from storage for a record the system draws.
    expect(mocks.tenantTx).not.toHaveBeenCalled();
  });

  it("draws_a_letter_acknowledgement_or_resume_in_its_own_template", async () => {
    mocks.renderLibraryDocument.mockResolvedValueOnce({ bytes: DRAWN, fileName: "offer-E1001.pdf" });
    const file = await produceDocumentFile(access, subject({ title: "Offer letter - Asha Rao", source: "demo_seed" }));
    expect(file).toEqual({ bytes: DRAWN, mime: "application/pdf", fileName: "offer-E1001.pdf" });
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
  });

  it("serves_a_persons_upload_exactly_as_stored", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[{ content: UPLOADED.toString("base64"), object_key: null, mime: "application/pdf", file_name: "agreement-signed.pdf", scan: "available" }]]);
    const file = await produceDocumentFile(access, subject({ title: "Employment agreement - Asha Rao", source: "hr", hasStoredUpload: true }));
    expect(Buffer.from(file.bytes).equals(UPLOADED)).toBe(true);
    expect(file.mime).toBe("application/pdf");
    expect(file.fileName).toBe("agreement-signed.pdf");
    // The version read passes over a generated copy filed on top of the upload.
    const statement = (mocks.tenantTx.mock.calls[0]![1] as Array<{ text: string; values: unknown[] }>)[0]!;
    expect(statement.text).toContain("not (x.attributes ? 'template')");
    expect(statement.text).toContain("order by x.created_at desc limit 1");
    expect(statement.values).toEqual([T, D]);
    expect(mocks.renderLibraryDocument).not.toHaveBeenCalled();
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
  });

  it("serves_an_upload_that_carries_no_source_exactly_as_stored", async () => {
    // The shape the secure upload writes: no source on the document, no file name on the version.
    const scan = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);
    mocks.tenantTx.mockResolvedValueOnce([[{ content: scan.toString("base64"), object_key: null, mime: "image/png", file_name: null, scan: "available" }]]);
    const file = await produceDocumentFile(access, subject({ source: null, hasStoredUpload: true }));
    expect(Buffer.from(file.bytes).equals(scan)).toBe(true);
    expect(file.mime).toBe("image/png");
    expect(file.fileName).toBe("Passport - Asha Rao.png");
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
    expect(mocks.renderLibraryDocument).not.toHaveBeenCalled();
  });

  it("holds_back_an_upload_without_a_source_until_its_scan_passes_and_draws_nothing_meanwhile", async () => {
    for (const scan of ["pending_scan", "quarantined"]) {
      mocks.tenantTx.mockResolvedValueOnce([[{ content: UPLOADED.toString("base64"), object_key: null, mime: "application/pdf", file_name: null, scan }]]);
      await expect(produceDocumentFile(access, subject({ source: null, title: "Taxi receipt", hasStoredUpload: true }))).rejects.toMatchObject({ status: 409 });
    }
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
  });

  it("draws_a_record_without_a_source_that_the_system_generated_a_copy_of_or_issued", async () => {
    mocks.renderDocumentRecord.mockResolvedValue({ bytes: DRAWN, fileName: "Passport-Asha-Rao.pdf" });
    await expect(produceDocumentFile(access, subject({ source: null, hasStoredUpload: true, hasGeneratedCopy: true }))).resolves.toMatchObject({ mime: "application/pdf" });
    await expect(produceDocumentFile(access, subject({ source: null, hasStoredUpload: true, isIssuedLetter: true }))).resolves.toMatchObject({ mime: "application/pdf" });
    // Nothing is read from storage for either.
    expect(mocks.tenantTx).not.toHaveBeenCalled();
  });

  it("answers_404_for_an_upload_whose_file_is_gone_and_draws_nothing_in_its_place", async () => {
    await expect(produceDocumentFile(access, subject({ source: "self", title: "Resume - Asha Rao" }))).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    // The list said a file is stored, but the version no longer holds it.
    mocks.tenantTx.mockResolvedValueOnce([[]]);
    await expect(produceDocumentFile(access, subject({ source: "hr", hasStoredUpload: true }))).rejects.toMatchObject({ status: 404 });
    mocks.tenantTx.mockResolvedValueOnce([[{ content: null, object_key: null, mime: "application/pdf", file_name: "a.pdf", scan: "available" }]]);
    await expect(produceDocumentFile(access, subject({ source: "hr", hasStoredUpload: true }))).rejects.toMatchObject({ status: 404 });
    expect(mocks.renderLibraryDocument).not.toHaveBeenCalled();
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
  });

  it("holds_back_an_upload_that_has_not_passed_its_check", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[{ content: UPLOADED.toString("base64"), object_key: null, mime: "application/pdf", file_name: "a.pdf", scan: "pending" }]]);
    await expect(produceDocumentFile(access, subject({ source: "self", hasStoredUpload: true }))).rejects.toMatchObject({ status: 409 });
  });

  it("does_not_draw_a_payslip_record_that_has_no_payroll_run", async () => {
    await expect(produceDocumentFile(access, subject({ title: "Payslip March 2026", source: "demo_seed" }))).rejects.toMatchObject({ status: 404, message: expect.stringContaining("payroll run") });
    // Linked as a payslip, but the run's payslip is not there any more.
    mocks.tenantTx.mockResolvedValueOnce([[]]);
    await expect(produceDocumentFile(access, subject({ title: "Payslip March 2026", isPayslip: true }))).rejects.toMatchObject({ status: 404, message: expect.stringContaining("payroll run") });
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
  });

  it("answers_404_when_the_employee_behind_a_drawn_record_is_not_found", async () => {
    mocks.renderDocumentRecord.mockResolvedValueOnce(null);
    await expect(produceDocumentFile(access, subject())).rejects.toMatchObject({ status: 404 });
  });
});

describe("stored upload sql", () => {
  it("counts_only_bytes_a_person_filed", () => {
    const condition = storedUploadCondition("v");
    expect(condition).toContain("v.attributes ? 'content_base64' or v.attributes ? 'object_key'");
    expect(condition).toContain("not (v.attributes ? 'template')");
    expect(condition).toContain("<> 'db-sync-05d'");
  });

  it("looks_for_a_stored_upload_on_documents_a_person_filed_and_on_documents_with_no_source", () => {
    expect(STORED_UPLOAD_LATERAL).toContain("(d.attributes->>'source' in ('hr', 'self') or coalesce(d.attributes->>'source', '') = '')");
    expect(STORED_UPLOAD_LATERAL).not.toContain("content_base64' as");
    expect(PAYSLIP_LATERAL).toContain("x.document_id = d.id");
  });

  it("asks_whether_the_system_generated_a_copy_only_of_documents_with_no_source", () => {
    expect(generatedCopyCondition("v")).toBe("(v.attributes ? 'template' or v.attributes->>'source' = 'db-sync-05d')");
    expect(GENERATED_COPY_LATERAL).toContain("coalesce(d.attributes->>'source', '') = ''");
    expect(GENERATED_COPY_LATERAL).toContain(generatedCopyCondition("x"));
    expect(GENERATED_COPY_LATERAL).toContain(") gc on true");
    // The mark is read from the version itself, so it still answers after the generated bytes are dropped.
    expect(GENERATED_COPY_LATERAL).not.toContain("content_base64");
    expect(SOURCE_COLUMN).toBe("nullif(d.attributes->>'source', '')");
    expect(ISSUED_LETTER_COLUMN).toBe("(d.attributes ? 'letter_id')");
  });
});
