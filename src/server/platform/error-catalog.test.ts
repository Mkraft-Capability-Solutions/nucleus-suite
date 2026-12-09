import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ERROR_CATALOG, messageKeyFor } from "./error-catalog";

const LOCALES = ["en", "hi", "mr", "ta", "te", "bn", "es", "fr", "de", "ja", "ar"];

describe("error catalog", () => {
  it("resolves catalogued code and issue pairs only", () => {
    expect(messageKeyFor("QUOTA_EXCEEDED", "tenant_quota")).toBe("errors.documents_tenant_quota");
    expect(messageKeyFor("QUOTA_EXCEEDED", "nope")).toBeUndefined();
    expect(messageKeyFor("UNKNOWN", "x")).toBeUndefined();
  });
  it("has every message key in all 11 locales with the used and limit placeholders", () => {
    const keys = Object.values(ERROR_CATALOG).flatMap((entry) => Object.values(entry.messageKeys));
    expect(keys.length).toBe(3);
    for (const locale of LOCALES) {
      const dict = JSON.parse(readFileSync(`src/locales/${locale}/errors.json`, "utf8")) as Record<string, string>;
      for (const key of keys) {
        const text = dict[key.replace(/^errors\./, "")];
        expect(text, `${locale} ${key}`).toBeTruthy();
        expect(text).toContain("{used}");
        expect(text).toContain("{limit}");
      }
    }
  });
});
