import { describe, expect, it } from "vitest";
import { dossierDetails, parseRecord } from "./useDossierRecord";

const t = (_key: string, fallback: string) => fallback;
const body = {
  data: {
    type: "employee", id: "e-1", version: 3, employeeCode: "E0036", firstName: "Asha", lastName: "Rao", workEmail: "asha@example.com",
    designation: "Analyst", department: "Finance", location: "HQ", category: "regular", status: "active", joiningDate: "2023-06-21",
    basicSalary: { amount: "95000.00", currency: "INR" }, salaryMasked: false, currency: "INR", metadata: { gender: "female" },
    identity: { dateOfBirth: "1998-08-16", panLast4: "805T", aadhaarLast4: "1234", uan: "1031", esicNumber: null, bankName: "HDFC Bank", bankIfsc: "HDFC0001",
      bankAccountLast4: "4321", emergencyContactName: "Ravi Rao", emergencyContactPhone: "+91 90000 00000", emergencyContactRelation: "Father",
      workerCategory: "WC-PERM", otEligibility: null, hasRestDays: true, nationality: "IN", legalEntityName: "Example Pvt. Ltd.", shiftName: "General shift", activeLoans: 0 },
  },
};

describe("dossier record", () => {
  it("reads_fields_spread_on_data_as_the_people_api_returns_them", () => {
    const record = parseRecord(body);
    expect(record?.id).toBe("e-1");
    expect(record?.identity?.dateOfBirth).toBe("1998-08-16");
  });

  it("maps_the_record_to_every_dossier_field", () => {
    const details = dossierDetails(parseRecord(body)!, t, "en");
    expect(details).toMatchObject({
      gender: "Female", dateOfBirth: "1998-08-16", nationality: "India", pan: "•••• •••• 805T", uan: "1031", bankName: "HDFC Bank",
      accountNumber: "4321", legalEntityName: "Example Pvt. Ltd.", shiftName: "General shift", basicSalary: "95000.00", paymentMode: "Bank transfer",
      emergencyContactName: "Ravi Rao (Father)", weeklyOff: "Weekly rest day applies",
    });
  });

  it("rejects_a_body_without_a_record", () => {
    expect(parseRecord({ error: { code: "NOT_FOUND" } })).toBeNull();
  });
});
