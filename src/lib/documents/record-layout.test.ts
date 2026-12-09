import { describe, expect, it } from "vitest";
import { emptyIdentity } from "./company-header";
import { recordFacts, recordKind, renderRecordPdf, type RecordHolder } from "./record-layout";

const holder: RecordHolder = {
  panNumber: "ABCDE1234F", aadhaarLast4: "4417", passportLast4: "7890", visaLast4: "5521", workPermitNumber: "WP-2025-889123",
  passportIssuedOn: "2019-03-03", passportExpiresOn: "2029-03-02", passportCountry: "India",
  visaIssuedOn: "2024-01-10", visaExpiresOn: "2027-01-09", visaCountry: "United Arab Emirates", workPermitExpiresOn: "2027-06-30",
  institute: "Example Institute of Technology",
};
const none = { code: null, issuedOn: null, expiresOn: null };

describe("document record kind", () => {
  it("reads_the_kind_from_the_title_before_the_person", () => {
    expect(recordKind("Aadhaar card - Asha Rao")).toBe("aadhaar");
    expect(recordKind("PAN card - Asha Rao")).toBe("pan");
    expect(recordKind("Passport")).toBe("passport");
    expect(recordKind("Work permit – Asha Rao")).toBe("work_permit");
    expect(recordKind("Visa Letter")).toBe("visa");
    expect(recordKind("Degree certificate - Asha Rao")).toBe("education");
    expect(recordKind("Medical fitness certificate")).toBe("other");
    // The person's name is not part of the kind.
    expect(recordKind("Tax residency certificate - Pan Visa")).toBe("other");
  });
});

describe("document record facts", () => {
  it("masks_every_identifying_number_to_its_last_four_characters", () => {
    expect(recordFacts("pan", none, holder).number).toBe("XXXXXX234F");
    expect(recordFacts("aadhaar", none, holder).number).toBe("XXXX4417");
    expect(recordFacts("passport", none, holder).number).toBe("XXXX7890");
    expect(recordFacts("visa", none, holder).number).toBe("XXXX5521");
    expect(recordFacts("work_permit", none, holder).number).toBe("XXXXXXXXXX9123");
    expect(recordFacts("other", { ...none, code: "TRC-AE-2026-0083315" }, holder).number).toBe("XXXXXXXXXXXXXXX3315");
  });

  it("uses_the_documents_own_dates_first_and_the_employee_record_after", () => {
    expect(recordFacts("passport", none, holder)).toMatchObject({ issuedOn: "2019-03-03", expiresOn: "2029-03-02", issuer: "India" });
    expect(recordFacts("passport", { code: null, issuedOn: "2021-05-19", expiresOn: "2031-05-18" }, holder)).toMatchObject({ issuedOn: "2021-05-19", expiresOn: "2031-05-18" });
    expect(recordFacts("education", none, holder)).toEqual({ number: null, issuedOn: null, expiresOn: null, issuer: "Example Institute of Technology" });
  });

  it("leaves_a_value_that_is_not_on_record_empty", () => {
    const blank: RecordHolder = { ...holder, panNumber: null, aadhaarLast4: null, passportLast4: null, passportIssuedOn: null, passportExpiresOn: null, passportCountry: null };
    expect(recordFacts("pan", none, blank)).toEqual({ number: null, issuedOn: null, expiresOn: null, issuer: null });
    expect(recordFacts("passport", none, blank)).toEqual({ number: null, issuedOn: null, expiresOn: null, issuer: null });
    // The number filed with the document stands in when the employee record has none.
    expect(recordFacts("aadhaar", { ...none, code: "DOC-B2BE5E42" }, blank).number).toBe("XXXXXXXX5E42");
  });
});

describe("document record sheet", () => {
  const render = (rows: Array<{ label: string; value: string }>, masked = true) =>
    Buffer.from(renderRecordPdf({ identity: emptyIdentity("Example Industries Pvt. Ltd."), title: "PAN card - Asha Rao", rows, masked, generatedOn: "10 Dec 2026" })).toString("latin1");

  it("draws_a_one_page_pdf_on_the_company_letterhead_with_the_rows_on_record", () => {
    const text = render([{ label: "Document type", value: "PAN card" }, { label: "Employee name", value: "Asha Rao" }, { label: "Document number", value: "XXXXXX234F" }]);
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(text.match(/\/Type \/Page\b/g)?.length).toBe(1);
    for (const printed of ["Example Industries Pvt. Ltd.", "DOCUMENT RECORD", "PAN card - Asha Rao", "Asha Rao", "XXXXXX234F", "last four characters", "not a copy of the original document"]) expect(text).toContain(printed);
    expect(text).not.toContain("ABCDE1234F");
  });

  it("prints_no_row_and_no_placeholder_for_a_value_that_is_missing", () => {
    const text = render([{ label: "Document type", value: "Degree certificate" }, { label: "Valid until", value: " " }], false);
    expect(text).toContain("Degree certificate");
    expect(text).not.toContain("Valid until");
    expect(text).not.toContain("last four characters");
    expect(text).not.toMatch(/\((-|N\/A|null|undefined)\) Tj/);
  });

  it("continues_on_a_second_page_when_the_rows_do_not_fit", () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({ label: `Field ${index + 1}`, value: `Value ${index + 1}` }));
    const text = render(rows, false);
    expect(text.match(/\/Type \/Page\b/g)?.length).toBe(2);
    expect(text).toContain("Page 2 of 2");
  });
});
