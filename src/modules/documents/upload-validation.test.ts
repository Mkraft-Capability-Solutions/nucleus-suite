import { describe, expect, it } from "vitest";
import { LIBRARY_UPLOAD_ORDER, VAULT_UPLOAD_ORDER, firstInvalid, validateLibraryUpload, validateVaultUpload } from "./upload-validation";

const TODAY = "2026-06-15";
const file = new File(["%PDF-1.7"], "passport.pdf", { type: "application/pdf" });

describe("validateLibraryUpload", () => {
  it("asks for the folder, file, type and title in form order", () => {
    const errors = validateLibraryUpload({ employeeId: "", typeId: "", title: " ", file: null, issuedOn: "", expiresOn: "" }, TODAY);
    expect(errors).toEqual({ person: "upload_need_person", file: "upload_need_file", type: "upload_need_type", title: "upload_need_title" });
    expect(firstInvalid(LIBRARY_UPLOAD_ORDER, errors)).toBe("person");
  });

  it("refuses an issue date in the future and an expiry on or before the issue date", () => {
    const base = { employeeId: "e1", typeId: "t1", title: "Passport", file };
    expect(validateLibraryUpload({ ...base, issuedOn: "2026-06-16", expiresOn: "" }, TODAY)).toEqual({ issued: "upload_issued_future" });
    expect(validateLibraryUpload({ ...base, issuedOn: "2026-01-01", expiresOn: "2026-01-01" }, TODAY)).toEqual({ expires: "upload_expiry_order" });
    expect(validateLibraryUpload({ ...base, issuedOn: "2026-01-01", expiresOn: "2036-01-01" }, TODAY)).toEqual({});
  });
});

describe("validateVaultUpload", () => {
  it("needs a category and a file, and refuses a past expiry date", () => {
    const errors = validateVaultUpload({ category: "", file: null, expiryDate: "2026-06-14" }, TODAY);
    expect(errors).toEqual({ category: "vault_category_required", file: "vault_file_required", expiryDate: "vault_expiry_past" });
    expect(firstInvalid(VAULT_UPLOAD_ORDER, errors)).toBe("category");
    expect(validateVaultUpload({ category: "VISA", file, expiryDate: TODAY }, TODAY)).toEqual({});
    expect(firstInvalid(VAULT_UPLOAD_ORDER, {})).toBeNull();
  });
});
