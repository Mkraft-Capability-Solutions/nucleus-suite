import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

const mocks = vi.hoisted(() => ({ tenantTx: vi.fn(), recompute: vi.fn(), renderLibraryDocument: vi.fn(), renderDocumentRecord: vi.fn(), allowed: new Set<string>() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => {
  const sqlClient = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }), { query: (text: string, values: unknown[]) => ({ text, values }) });
  return { sqlClient };
});
vi.mock("@/server/platform/access", () => ({ tenantTx: mocks.tenantTx, uuidOrNull: (value: string | null) => value }));
vi.mock("@/server/identity/authorization", () => ({ authorize: (_: unknown, request: { action: string }) => ({ allowed: mocks.allowed.has(request.action) }) }));
vi.mock("@/server/alerts/engine", () => ({ recomputeEmployeeAlerts: mocks.recompute }));
vi.mock("@/server/storage/usage", () => ({ loadUsage: async () => ({ employeeUsedBytes: 0, tenantUsedBytes: 0 }), usageReport: vi.fn() }));
vi.mock("@/server/documents/runtime-render", () => ({ renderLibraryDocument: mocks.renderLibraryDocument, renderDocumentRecord: mocks.renderDocumentRecord }));
vi.mock("@/server/documents/company-identity", () => ({ loadCompanyIdentity: vi.fn() }));
vi.mock("@/server/payroll/components", () => ({ listComponents: vi.fn() }));
vi.mock("@/server/payroll/payslips", () => ({ buildPayslipLines: vi.fn() }));

const people = await import("@/server/documents/people");
const signed = await import("@/lib/documents/signed-url");

const T = "00000000-0000-4000-8000-000000000001";
const E = "00000000-0000-4000-8000-0000000000e1";
const OTHER = "00000000-0000-4000-8000-0000000000e2";
const C = "00000000-0000-4000-8000-0000000000c1";
const G = "00000000-0000-4000-8000-0000000000a1";
const access = (employeeId: string | null = null) => ({ tenantId: T, context: { actorUserId: "00000000-0000-4000-8000-0000000000f1", membershipId: "m-1", tenantId: T, employeeId, permissions: [], roles: [] } }) as unknown as Access;
const PDF = Buffer.from("%PDF-1.4 test").toString("base64");
const SECRET = "x".repeat(40);

beforeEach(() => {
  mocks.tenantTx.mockReset(); mocks.recompute.mockReset(); mocks.renderLibraryDocument.mockReset(); mocks.renderDocumentRecord.mockReset(); mocks.allowed.clear();
  process.env[signed.SIGNING_SECRET_ENV] = SECRET;
});

describe("vault rules", () => {
  it("limits self reach to one's own folder", () => {
    expect(people.mayReach("all", null, E)).toBe(true);
    expect(people.mayReach("self", E, E)).toBe(true);
    expect(people.mayReach("self", E, OTHER)).toBe(false);
    expect(people.mayReach("self", null, E)).toBe(false);
    expect(people.mayReach(null, E, E)).toBe(false);
  });
  it("builds the scoped storage key", () => {
    expect(people.storageKey(G, C, E, "f")).toBe(`group/${G}/company/${C}/employees/${E}/f`);
  });
  it("accepts only PDF, PNG, JPEG and WebP by their bytes", () => {
    expect(people.checkVaultFile(new Uint8Array(Buffer.from("%PDF-1.7")), "a.pdf").mime).toBe("application/pdf");
    expect(() => people.checkVaultFile(new Uint8Array(Buffer.from("hello")), "a.txt")).toThrow(/PDF, PNG, JPEG or WebP/);
    expect(() => people.checkVaultFile(new Uint8Array(0), "a.pdf")).toThrow(/empty/);
    expect(() => people.checkVaultFile(new Uint8Array(10 * 1024 * 1024 + 1), "a.pdf")).toThrow(/10 MB/);
  });
  it("validates categories in the schema", () => {
    expect(people.vaultUploadSchema.safeParse({ category: "PASSPORT", fileName: "a.pdf", contentBase64: PDF }).success).toBe(true);
    expect(people.vaultUploadSchema.safeParse({ category: "AADHAAR", fileName: "a.pdf", contentBase64: PDF }).success).toBe(false);
  });
});

describe("signed links", () => {
  const V = "00000000-0000-4000-8000-0000000000d9";
  /** One vault row as the shared select returns it (a record the system draws unless a test says otherwise). */
  const linkRow = (patch: Record<string, unknown> = {}) => ({
    id: V, document_id: "00000000-0000-4000-8000-0000000000d1", company_id: C, title: "Passport - Asha Rao", file_title: "Passport - Asha Rao", document_category: "PASSPORT",
    file_name: "Passport_E1001.pdf", mime_type: "application/pdf", file_size_bytes: "61234", expiry_date: null, created_at: "2026-12-09 17:51:14+00", uploaded_by: "HR", source: "db-sync-05g",
    has_stored: false, stored_mime: null, stored_size: null, stored_file_name: null, has_generated: false, is_letter: false, misfiled: false, payslip_id: null, ...patch,
  });

  it("verifies signature and expiry", () => {
    const now = Date.UTC(2026, 0, 1);
    const { token } = signed.signToken({ t: T, d: "d", e: E, m: "view" }, SECRET, now);
    expect(signed.verifyToken(token, SECRET, now + 1000).ok).toBe(true);
    expect(signed.verifyToken(token, SECRET, now + 5 * 60 * 1000 + 1).reason).toBe("expired");
    expect(signed.verifyToken(token, "y".repeat(40), now).reason).toBe("signature");
    expect(signed.verifyToken(`${token.split(".")[0]}x.${token.split(".")[1]}`, SECRET, now).reason).toBe("signature");
    expect(signed.verifyToken("garbage", SECRET, now).reason).toBe("malformed");
  });
  it("fails fast without a secret", () => {
    expect(() => signed.signingSecret({})).toThrow(/DOCUMENT_URL_SIGNING_SECRET/);
    expect(() => signed.signingSecret({ DOCUMENT_URL_SIGNING_SECRET: "short" })).toThrow();
  });
  it("refuses a link from another tenant", async () => {
    const { token } = signed.signToken({ t: "00000000-0000-4000-8000-000000000999", d: "d", e: E, m: "view" }, SECRET);
    await expect(people.readSignedFile(access(), token)).rejects.toMatchObject({ status: 403 });
    expect(mocks.tenantTx).not.toHaveBeenCalled();
  });
  it("logs every issued link in the access log", async () => {
    mocks.allowed.add("document.read");
    mocks.tenantTx.mockResolvedValueOnce([[linkRow()]]).mockResolvedValueOnce([[], []]);
    const link = await people.issueAccessLink(access(), E, V, "download", "r");
    expect(link.url).toContain("/api/v1/documents/people/file?token=");
    // The row is read with the facts its file is planned from, for this folder only.
    const lookup = (mocks.tenantTx.mock.calls[0]![1] as Array<{ text: string; values: unknown[] }>)[0]!;
    expect(lookup.text).toContain(") sv on true");
    expect(lookup.text).toContain("(d.employee_id is distinct from ed.employee_id) as misfiled");
    expect(lookup.values).toEqual([T, E, V]);
    const statements = mocks.tenantTx.mock.calls[1]![1] as Array<{ text: string; values: unknown[] }>;
    expect(statements[0]!.text).toContain("insert into document_access_log");
    expect(statements[0]!.values).toContain("download");
    expect(statements[0]!.values).toContain(C);
  });
  it("issues_no_link_and_logs_nothing_for_a_row_that_has_no_file_to_open", async () => {
    mocks.allowed.add("document.read");
    const refused = [
      // Filed in this folder, but the document belongs to another person: the signed link would answer 404.
      linkRow({ title: "Warning letter - Someone Else", file_title: "Warning letter - Someone Else", source: "seed", misfiled: true }),
      // A person's upload whose file is gone, and a payslip record with no payroll run behind it.
      linkRow({ source: "self" }),
      linkRow({ title: "Payslip March 2026", file_title: "Payslip March 2026", source: "demo_seed" }),
    ];
    for (const row of refused) {
      mocks.tenantTx.mockReset();
      mocks.tenantTx.mockResolvedValueOnce([[row]]);
      await expect(people.issueAccessLink(access(), E, V, "view", "r")).rejects.toMatchObject({ status: 404, message: "No file is stored for this document." });
      // Only the lookup ran: no access log row, no audit entry.
      expect(mocks.tenantTx).toHaveBeenCalledTimes(1);
    }
  });
});

describe("vault file", () => {
  const D = "00000000-0000-4000-8000-0000000000d1";
  const V = "00000000-0000-4000-8000-0000000000d9";
  const DRAWN = new Uint8Array(Buffer.from("%PDF-1.4 drawn"));
  const UPLOADED = Buffer.from("%PDF-1.7 the file the person uploaded");
  const token = (mode: "view" | "download" = "view") => signed.signToken({ t: T, d: V, e: E, m: mode }, SECRET).token;
  /** The library's row for the document behind the vault entry (no stored bytes unless a test says so). */
  const libraryRow = (patch: Record<string, unknown> = {}) => ({
    id: D, title: "Passport - Asha Rao", code: null, type: "Passport", type_id: "00000000-0000-4000-8000-0000000000b1", classification: "identity",
    employee_id: E, employee_code: "E1001", employee_name: "Asha Rao", designation: "Analyst", department: "Finance", company_id: C, company: "Acme", former: false,
    stored_mime: null, stored_size: null, stored_file_name: null, has_stored: false, raw_source: "db-sync-05g", has_generated: false, is_letter: false,
    uploaded_at: "2026-12-09 17:51:14+00", uploaded_by: "HR", source: "record", uploaded_by_employee: null, verification: "verified",
    issued_on: "2019-03-03", expires_on: "2029-03-02", is_payslip: false, ...patch,
  });

  it("draws_a_system_document_that_has_no_stored_bytes", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[{ document_id: D }]]).mockResolvedValueOnce([[libraryRow()]]);
    mocks.renderDocumentRecord.mockResolvedValueOnce({ bytes: DRAWN, fileName: "Passport-Asha-Rao.pdf" });
    const file = await people.readSignedFile(access(), token("download"));
    expect(file).toEqual({ bytes: DRAWN, mime: "application/pdf", fileName: "Passport-Asha-Rao.pdf", mode: "download" });
    expect(mocks.renderDocumentRecord).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: D, employeeId: E, type: "Passport" }));
    // The vault row is looked up by the ids inside the signed link, in the caller's tenant.
    const lookup = (mocks.tenantTx.mock.calls[0]![1] as Array<{ text: string; values: unknown[] }>)[0]!;
    expect(lookup.values).toEqual([T, V, E]);
  });

  it("draws_a_letter_in_its_template", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[{ document_id: D }]]).mockResolvedValueOnce([[libraryRow({ title: "Appointment letter - Asha Rao", raw_source: "demo_seed" })]]);
    mocks.renderLibraryDocument.mockResolvedValueOnce({ bytes: DRAWN, fileName: "appointment-E1001.pdf" });
    const file = await people.readSignedFile(access(), token());
    expect(file).toMatchObject({ mime: "application/pdf", fileName: "appointment-E1001.pdf", mode: "view" });
  });

  it("serves_an_uploaded_document_exactly_as_stored", async () => {
    mocks.tenantTx
      .mockResolvedValueOnce([[{ document_id: D }]])
      .mockResolvedValueOnce([[libraryRow({ title: "Visa – Asha Rao", raw_source: "hr", source: "hr", has_stored: true, stored_mime: "application/pdf", stored_size: "37", stored_file_name: "visa.pdf" })]])
      .mockResolvedValueOnce([[{ content: UPLOADED.toString("base64"), object_key: null, mime: "application/pdf", file_name: "visa.pdf", scan: "available" }]]);
    const file = await people.readSignedFile(access(), token());
    expect(Buffer.from(file.bytes).equals(UPLOADED)).toBe(true);
    expect(file).toMatchObject({ mime: "application/pdf", fileName: "visa.pdf", mode: "view" });
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
    expect(mocks.renderLibraryDocument).not.toHaveBeenCalled();
  });

  it("answers_404_for_an_uploaded_document_with_no_bytes", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[{ document_id: D }]]).mockResolvedValueOnce([[libraryRow({ raw_source: "self", source: "self" })]]);
    await expect(people.readSignedFile(access(), token())).rejects.toMatchObject({ status: 404 });
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
  });

  it("answers_404_when_the_vault_row_or_its_document_is_gone_or_belongs_to_someone_else", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[]]);
    await expect(people.readSignedFile(access(), token())).rejects.toMatchObject({ status: 404 });
    mocks.tenantTx.mockResolvedValueOnce([[{ document_id: D }]]).mockResolvedValueOnce([[]]);
    await expect(people.readSignedFile(access(), token())).rejects.toMatchObject({ status: 404 });
    mocks.tenantTx.mockResolvedValueOnce([[{ document_id: D }]]).mockResolvedValueOnce([[libraryRow({ employee_id: OTHER })]]);
    await expect(people.readSignedFile(access(), token())).rejects.toMatchObject({ status: 404 });
    expect(mocks.renderDocumentRecord).not.toHaveBeenCalled();
  });

  it("lists_what_can_be_opened_without_a_stale_size_for_drawn_documents", async () => {
    mocks.allowed.add("document.read");
    const vaultRow = (patch: Record<string, unknown>) => ({
      id: V, document_id: D, title: "Passport - Asha Rao", file_title: "Passport - Asha Rao", document_category: "PASSPORT", file_name: "Passport_E1001.pdf", mime_type: "application/pdf",
      file_size_bytes: "61234", expiry_date: null, created_at: "2026-12-09 17:51:14+00", uploaded_by: "HR", source: "db-sync-05g",
      has_stored: false, stored_mime: null, stored_size: null, stored_file_name: null, has_generated: false, is_letter: false, misfiled: false, payslip_id: null, ...patch,
    });
    mocks.tenantTx
      .mockResolvedValueOnce([[{ id: E, employee_code: "E1", name: "Asha Rao", company_id: C, company: "Acme" }]])
      .mockResolvedValueOnce([[
        vaultRow({}),
        vaultRow({ id: "v2", title: "Visa – Asha Rao", file_title: "Visa – Asha Rao", source: "hr", has_stored: true, stored_mime: "image/png", stored_size: "2048", stored_file_name: "visa.png", file_name: "visa.png", mime_type: "image/png", file_size_bytes: "2048" }),
        vaultRow({ id: "v3", title: "Contract – Asha Rao", file_title: "Contract – Asha Rao", source: "self" }),
        vaultRow({ id: "v4", title: "Payslip March 2026", file_title: "Payslip March 2026", source: "demo_seed" }),
        vaultRow({ id: "v5", title: "Payslip April 2026", file_title: "Payslip April 2026", source: null, payslip_id: "p-1" }),
        // Filed without a source through an older upload path: still the person's file, served as stored.
        vaultRow({ id: "v6", title: "Passport scan", file_title: "Passport scan", source: null, has_stored: true, stored_mime: "image/jpeg", stored_size: "4096", stored_file_name: null, file_name: "scan.jpg", mime_type: "image/jpeg", file_size_bytes: "4096" }),
        // No source, but the system generated a copy of it: a record it holds, drawn.
        vaultRow({ id: "v7", source: null, has_stored: true, has_generated: true, stored_mime: "application/pdf", stored_size: "1500" }),
        // The document belongs to another person: listed, but not opened from this folder (the signed link refuses it).
        vaultRow({ id: "v8", title: "Warning letter - Someone Else", file_title: "Warning letter - Someone Else", source: "seed", misfiled: true }),
      ]]);
    const folder = await people.listEmployeeDocuments(access(), E);
    expect(folder.documents.map((document) => [document.canOpen, document.generated, document.fileSizeBytes, document.mimeType])).toEqual([
      [true, true, null, "application/pdf"],
      [true, false, 2048, "image/png"],
      [false, false, null, "application/pdf"],
      [false, false, null, "application/pdf"],
      [true, true, null, "application/pdf"],
      [true, false, 4096, "image/jpeg"],
      [true, true, null, "application/pdf"],
      [false, false, null, "application/pdf"],
    ]);
    expect(folder.documents[5]!.fileName).toBe("scan.jpg");
    expect(folder.documents[4]!.payslipId).toBe("p-1");
    const list = (mocks.tenantTx.mock.calls[1]![1] as Array<{ text: string; values: unknown[] }>)[0]!;
    expect(list.text).toContain(") sv on true");
    expect(list.text).toContain(") gc on true");
    expect(list.values).toEqual([T, E]);
  });
});

describe("upload", () => {
  it("refuses a self user uploading to someone else", async () => {
    mocks.allowed.add("document.self.write");
    await expect(people.uploadEmployeeDocument(access(E), OTHER, { category: "VISA", fileName: "a.pdf", contentBase64: PDF }, "r")).rejects.toMatchObject({ status: 403 });
  });
  it("writes documents, version, vault row and audit in one transaction and recomputes alerts on expiry", async () => {
    mocks.allowed.add("document.write");
    mocks.tenantTx
      .mockResolvedValueOnce([[{ id: E, employee_code: "E1", name: "Asha Rao", company_id: C, company: "Acme" }]])
      .mockResolvedValueOnce([[{ id: G }], [{ id: "00000000-0000-4000-8000-0000000000b1" }], [], [{ name: "HR" }]])
      .mockResolvedValueOnce([]);
    const created = await people.uploadEmployeeDocument(access(), E, { category: "VISA", fileName: "visa.pdf", contentBase64: PDF, expiryDate: "2099-01-01" }, "r");
    const writes = mocks.tenantTx.mock.calls[2]![1] as Array<{ text: string; values: unknown[] }>;
    expect(writes.map((entry) => entry.text.match(/insert into (\w+)/)?.[1])).toEqual(["documents", "document_versions", "employee_documents", "audit_events"]);
    expect(String(writes[2]!.values.find((value) => typeof value === "string" && value.startsWith("group/")))).toMatch(new RegExp(`^group/${G}/company/${C}/employees/${E}/`));
    expect(mocks.recompute).toHaveBeenCalledWith(expect.anything(), E);
    expect(created.alertsRecomputed).toBe(true);
  });
  it("needs a company on the employee", async () => {
    mocks.allowed.add("document.write");
    mocks.tenantTx.mockResolvedValueOnce([[{ id: E, employee_code: "E1", name: "Asha", company_id: null, company: null }]]);
    await expect(people.uploadEmployeeDocument(access(), E, { category: "OTHER", fileName: "a.pdf", contentBase64: PDF }, "r")).rejects.toMatchObject({ status: 422 });
  });
});
