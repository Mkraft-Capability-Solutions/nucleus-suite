import { describe, expect, it } from "vitest";
import { storedFileName } from "./file-types";

describe("stored file name", () => {
  it("keeps_the_name_the_file_was_uploaded_under", () => {
    expect(storedFileName("agreement-signed.pdf", "Employment agreement - Asha Rao", "application/pdf")).toBe("agreement-signed.pdf");
  });

  it("names_a_file_stored_without_one_by_its_title_and_type", () => {
    expect(storedFileName(null, "Passport - Asha Rao", "application/pdf")).toBe("Passport - Asha Rao.pdf");
    expect(storedFileName(null, "Taxi receipt", "image/jpeg")).toBe("Taxi receipt.jpg");
    // A type the library does not know gets no invented extension.
    expect(storedFileName(null, "Scan", "application/x-unknown")).toBe("Scan");
    expect(storedFileName(null, "Scan", null)).toBe("Scan");
  });
});
