import { describe, expect, it } from "vitest";
import { formatMessage } from "./icu-format";

describe("formatMessage", () => {
  it("substitutes simple arguments and leaves unknown ones visible", () => {
    expect(formatMessage("Hello {name}", { name: "Asha" })).toBe("Hello Asha");
    expect(formatMessage("Hello {name}", {})).toBe("Hello {name}");
  });

  it("chooses the plural form and formats #", () => {
    const template = "{count, plural, one {# item} other {# items}} you may decide";
    expect(formatMessage(template, { count: 1 })).toBe("1 item you may decide");
    expect(formatMessage(template, { count: 5 })).toBe("5 items you may decide");
    expect(formatMessage(template, { count: 1200 })).toBe("1,200 items you may decide");
  });

  it("prefers an exact =N form", () => {
    expect(formatMessage("{n, plural, =0 {none} one {# day} other {# days}}", { n: 0 })).toBe("none");
  });

  it("supports select and nested arguments", () => {
    const template = "{kind, select, visa {Visa for {name}} other {Document for {name}}}";
    expect(formatMessage(template, { kind: "visa", name: "Ravi" })).toBe("Visa for Ravi");
    expect(formatMessage(template, { kind: "pan", name: "Ravi" })).toBe("Document for Ravi");
  });

  it("uses the locale's plural rules and number format", () => {
    expect(formatMessage("{n, plural, one {# Tag} other {# Tage}}", { n: 2 }, "de")).toBe("2 Tage");
  });
});
