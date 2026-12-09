import { describe, expect, it } from "vitest";
import { monthsSince } from "./DossierSummary";

describe("monthsSince", () => {
  const today = new Date(2026, 11, 9);
  it("counts whole months", () => {
    expect(monthsSince("2024-12-09", today)).toBe(24);
    expect(monthsSince("2024-12-10", today)).toBe(23);
  });
  it("is null for missing, invalid or future dates", () => {
    expect(monthsSince(null, today)).toBeNull();
    expect(monthsSince("not a date", today)).toBeNull();
    expect(monthsSince("2027-01-01", today)).toBeNull();
  });
});
