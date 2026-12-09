import { describe, expect, it } from "vitest";
import { canProduceFile, isDrawnFile, isUnmarkedUpload, isUploadSource, planDocumentFile, runtimeKind } from "./file-plan";

const facts = (patch: Partial<Parameters<typeof planDocumentFile>[0]>) =>
  planDocumentFile({ source: "db-sync-05g", title: "Passport - Asha Rao", isPayslip: false, hasStoredUpload: false, hasGeneratedCopy: false, isIssuedLetter: false, ...patch });

describe("document file plan", () => {
  it("serves_a_persons_upload_as_stored_and_never_draws_in_its_place", () => {
    expect(facts({ source: "hr", hasStoredUpload: true })).toEqual({ via: "stored" });
    expect(facts({ source: "self", title: "Resume - Asha Rao", hasStoredUpload: true })).toEqual({ via: "stored" });
    // The upload is gone: nothing is drawn to stand in for what the person filed.
    expect(facts({ source: "hr", title: "Offer letter - Asha Rao" })).toEqual({ via: "none", reason: "upload_missing" });
    expect(canProduceFile(facts({ source: "self" }))).toBe(false);
  });

  it("draws_every_record_the_system_holds_without_stored_bytes", () => {
    expect(facts({ title: "Offer letter - Asha Rao" })).toEqual({ via: "template", kind: { kind: "letter", letterType: "offer" } });
    expect(facts({ title: "Policy acknowledgement - Asha Rao" })).toEqual({ via: "template", kind: { kind: "acknowledgement" } });
    expect(facts({ title: "Resume - Asha Rao" })).toEqual({ via: "template", kind: { kind: "resume" } });
    for (const title of ["Passport - Asha Rao", "Aadhaar card - Asha Rao", "PAN card", "Work permit", "Degree certificate - Asha Rao", "Medical fitness certificate", "Employment agreement", "Expense bill 14"]) {
      for (const source of ["db-sync-05g", "demo_seed", "record", "seed", null]) {
        const plan = facts({ title, source });
        expect(plan).toEqual({ via: "record" });
        expect(canProduceFile(plan)).toBe(true);
        expect(isDrawnFile(plan)).toBe(true);
      }
    }
  });

  it("serves_a_stored_file_that_carries_no_source_as_the_persons_upload_it_is", () => {
    // The secure upload (POST /api/v1/documents) and expense receipts file a person's document without a source.
    for (const source of [null, ""]) {
      expect(facts({ source, hasStoredUpload: true })).toEqual({ via: "stored" });
      // Never drawn in a template or as a payslip in place of the file the person filed.
      expect(facts({ source, title: "Resume - Asha Rao", hasStoredUpload: true })).toEqual({ via: "stored" });
      expect(facts({ source, title: "Offer letter - Asha Rao", hasStoredUpload: true })).toEqual({ via: "stored" });
      expect(facts({ source, title: "Payslip March 2026", isPayslip: true, hasStoredUpload: true })).toEqual({ via: "stored" });
    }
    const plan = facts({ source: null, title: "Taxi receipt", hasStoredUpload: true });
    expect(canProduceFile(plan)).toBe(true);
    expect(isDrawnFile(plan)).toBe(false);
  });

  it("draws_a_record_without_a_source_that_the_system_holds", () => {
    // Nothing stored: there is no file a person filed.
    expect(facts({ source: null })).toEqual({ via: "record" });
    // The system generated a copy of it: a record it holds, whose older stored bytes are not a person's file.
    expect(facts({ source: null, hasStoredUpload: true, hasGeneratedCopy: true })).toEqual({ via: "record" });
    expect(facts({ source: null, title: "Appointment letter - Asha Rao", hasStoredUpload: true, hasGeneratedCopy: true })).toEqual({ via: "template", kind: { kind: "letter", letterType: "appointment" } });
    // A letter the letters module issued keeps its text as sent; that text is the system's, not an upload.
    expect(facts({ source: null, title: "Offer letter - Asha Rao", hasStoredUpload: true, isIssuedLetter: true })).toEqual({ via: "template", kind: { kind: "letter", letterType: "offer" } });
    expect(facts({ source: null, title: "Letter of warning", hasStoredUpload: true, isIssuedLetter: true })).toEqual({ via: "record" });
    expect(isUnmarkedUpload({ source: null, hasStoredUpload: true, hasGeneratedCopy: false, isIssuedLetter: false })).toBe(true);
    expect(isUnmarkedUpload({ source: null, hasStoredUpload: false, hasGeneratedCopy: false, isIssuedLetter: false })).toBe(false);
  });

  it("draws_a_record_whose_source_the_system_wrote_whatever_bytes_it_still_holds", () => {
    for (const source of ["db-sync-05g", "demo_seed", "excel_v11_seed", "seed", "record", "system"]) {
      expect(facts({ source, hasStoredUpload: true })).toEqual({ via: "record" });
      expect(isUnmarkedUpload({ source, hasStoredUpload: true, hasGeneratedCopy: false, isIssuedLetter: false })).toBe(false);
    }
  });

  it("draws_a_payslip_only_from_a_payroll_run", () => {
    expect(facts({ title: "Payslip March 2026", isPayslip: true })).toEqual({ via: "payslip" });
    // A record linked to a payslip is a payslip whatever its title says.
    expect(facts({ title: "Appointment letter", isPayslip: true })).toEqual({ via: "payslip" });
    const orphan = facts({ title: "Payslip March 2026", source: "demo_seed" });
    expect(orphan).toEqual({ via: "none", reason: "payslip_without_run" });
    expect(canProduceFile(orphan)).toBe(false);
    expect(isDrawnFile(orphan)).toBe(false);
  });

  it("recognises_upload_sources_only", () => {
    expect(["hr", "self"].map(isUploadSource)).toEqual([true, true]);
    expect(["system", "record", "db-sync-05g", "demo_seed", "", null, undefined].map(isUploadSource)).toEqual([false, false, false, false, false, false, false]);
  });

  it("keeps_the_title_to_template_mapping", () => {
    expect(runtimeKind("Promotion letter")).toEqual({ kind: "letter", letterType: "increment" });
    expect(runtimeKind("Passport scan")).toBeNull();
  });
});
