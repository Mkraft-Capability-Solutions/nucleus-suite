import { describe, expect, it } from "vitest";
import { resolveActiveConsole, resolvePermittedConsoles } from "./console-resolution";

describe("resolvePermittedConsoles", () => {
  it("uses the persona list until the server answers", () => {
    expect(resolvePermittedConsoles(["S8"], null)).toEqual(["S8"]);
  });

  it("keeps a server cockpit the persona list does not name (regression: recruiter lost S4)", () => {
    expect(resolvePermittedConsoles(["S8"], ["S4", "S8"])).toEqual(["S8", "S4"]);
  });

  it("drops persona cockpits the server refuses but keeps non-cockpit ids", () => {
    expect(resolvePermittedConsoles(["S7", "S3", "S6", "S8", "custom"], ["S7", "S8"])).toEqual(["S7", "S8", "custom"]);
  });
});

describe("resolveActiveConsole", () => {
  it("keeps a permitted request", () => {
    expect(resolveActiveConsole("S8", ["S8", "S4"], "S4", "S8")).toBe("S8");
  });

  it("moves a refused request to the server landing console, not the first in the list", () => {
    expect(resolveActiveConsole("S1", ["S8", "S3"], "S3", "S8")).toBe("S3");
  });

  it("falls back to the first permitted console, then the fallback", () => {
    expect(resolveActiveConsole(null, ["S7"], null, "S8")).toBe("S7");
    expect(resolveActiveConsole(null, [], null, "S8")).toBe("S8");
  });
});
