/**
 * Client checks of the two document upload popups, mirroring what the upload routes refuse. Each returns
 * field → message key (the caller translates); the server re-checks everything, including the file's bytes.
 */

export type LibraryUploadField = "person" | "file" | "type" | "title" | "issued" | "expires";
export type LibraryUploadDraft = { employeeId: string; typeId: string; title: string; file: File | null; issuedOn: string; expiresOn: string };

/** Order the fields appear in, so the first invalid one can be focused. */
export const LIBRARY_UPLOAD_ORDER: ReadonlyArray<LibraryUploadField> = ["person", "file", "type", "title", "issued", "expires"];

export function validateLibraryUpload(draft: LibraryUploadDraft, today: string): Partial<Record<LibraryUploadField, string>> {
  const errors: Partial<Record<LibraryUploadField, string>> = {};
  if (!draft.employeeId) errors.person = "upload_need_person";
  if (!draft.file) errors.file = "upload_need_file";
  if (!draft.typeId) errors.type = "upload_need_type";
  if (!draft.title.trim()) errors.title = "upload_need_title";
  if (draft.issuedOn && draft.issuedOn > today) errors.issued = "upload_issued_future";
  if (draft.expiresOn && draft.issuedOn && draft.expiresOn <= draft.issuedOn) errors.expires = "upload_expiry_order";
  return errors;
}

export type VaultUploadField = "category" | "file" | "expiryDate";
export type VaultUploadDraft = { category: string; file: File | null; expiryDate: string };

export const VAULT_UPLOAD_ORDER: ReadonlyArray<VaultUploadField> = ["category", "file", "expiryDate"];

export function validateVaultUpload(draft: VaultUploadDraft, today: string): Partial<Record<VaultUploadField, string>> {
  const errors: Partial<Record<VaultUploadField, string>> = {};
  if (!draft.category) errors.category = "vault_category_required";
  if (!draft.file) errors.file = "vault_file_required";
  if (draft.expiryDate && draft.expiryDate < today) errors.expiryDate = "vault_expiry_past";
  return errors;
}

/** Categories whose documents expire; an expiry date drives the vault's renewal alerts. */
export const EXPIRING_CATEGORIES: ReadonlySet<string> = new Set(["PASSPORT", "VISA", "WORK_PERMIT"]);

/** The first field of `order` that has an error, or null. */
export function firstInvalid<F extends string>(order: ReadonlyArray<F>, errors: Partial<Record<F, string>>): F | null {
  return order.find((field) => Boolean(errors[field])) ?? null;
}
