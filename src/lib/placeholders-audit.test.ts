import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("audit:placeholders", () => {
  it("finds no dash placeholder beyond the committed baseline", () => {
    expect(() => execFileSync("node", ["scripts/audit/placeholders.mjs"], { stdio: "pipe" })).not.toThrow();
  });
});
