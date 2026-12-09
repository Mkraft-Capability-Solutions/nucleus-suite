import { describe, expect, it } from "vitest";
import { buildGstin, findSharedIdentifiers, gstinCheckChar, identifierProblems, isValidIdentifier } from "./identifiers";

describe("company identifiers", () => {
  it("computes the GSTIN check character", () => {
    expect(gstinCheckChar("27AAPFU0939F1Z")).toBe("V");
    expect(buildGstin("27", "AAPFU0939F")).toBe("27AAPFU0939F1ZV");
  });
  it("validates formats", () => {
    expect(isValidIdentifier("cin", "U72200MH2021PTC364518")).toBe(true);
    expect(isValidIdentifier("pan", "AAGCN5927R")).toBe(true);
    expect(isValidIdentifier("pan", "AAGXN5927R")).toBe(false);
    expect(isValidIdentifier("pf_code", "MH/PUN/0187342")).toBe(true);
    expect(isValidIdentifier("esi_code", "3300077125000099")).toBe(false);
  });
  it("reports identifiers shared between companies and state mismatches", () => {
    const shared = findSharedIdentifiers([{ slug: "a", values: { pan: "AAGCN5927R" } }, { slug: "b", values: { pan: "aagcn5927r", tan: "PNEN11926B" } }]);
    expect(shared).toEqual([{ key: "pan", value: "AAGCN5927R", slugs: ["a", "b"] }]);
    expect(identifierProblems({ pan: "AAGCN5927R", gstin: buildGstin("29", "AAGCN5927R") }, "MH")).toContain("gstin state code");
  });
});
