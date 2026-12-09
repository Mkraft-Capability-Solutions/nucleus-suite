import { describe, expect, it } from "vitest";
import { persistable } from "./persistent-cache";

describe("persistable (what may be written to the device)", () => {
  it("keeps ordinary workspace reads", () => {
    for (const path of ["/api/v1/cockpits/people-command-centre", "/api/v1/notifications", "/api/v1/leave-requests?status=pending", "/api/v1/organizations/hierarchy"]) {
      expect(persistable(path)).toBe(true);
    }
  });

  it("never stores sensitive reads on the device", () => {
    for (const path of [
      "/api/v1/payroll/control-room", "/api/v1/payslips", "/api/v1/employees/1/bank", "/api/v1/tax/declarations",
      "/api/v1/compensation/bands", "/api/v1/health/records", "/api/v1/visa/1", "/api/v1/documents/library/abc/file",
      "/api/v1/documents/library/abc",
    ]) {
      expect(persistable(path)).toBe(false);
    }
  });
});
