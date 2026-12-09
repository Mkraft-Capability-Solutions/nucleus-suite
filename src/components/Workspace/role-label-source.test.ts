import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const topNav = readFileSync("src/components/Workspace/TopNav.js", "utf8");

describe("header role label", () => {
  it("renders the API-provided role label and never a persona-derived or hardcoded one", () => {
    expect(topNav).toContain("user?.roleLabel");
    expect(topNav).not.toContain("platformOperatorRole");
    expect(topNav).not.toMatch(/userRole\.replace\(/);
  });
});
