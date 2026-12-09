import { describe, it, expect } from "vitest";
import { csvRows, parseCsv } from "./csv";
describe("spreadsheet-safe leave report export", () => {
  it("quotes delimiters and neutralizes formula prefixes", () => {
    expect(
      csvRows([
        ["Name", "Comment"],
        ["Employee", 'a,"b"'],
        ['=HYPERLINK("https://example.com")', "\t+SUM(1,2)"],
      ]),
    ).toContain('"a,""b"""');
    expect(csvRows([["=1+1", " @SUM(1,2)"]])).toBe('"\'=1+1","\' @SUM(1,2)"');
  });
});

describe("parseCsv", () => {
  it("reads quoted cells, escaped quotes, CRLF, BOM and skips blank rows", () => {
    const parsed = parseCsv('﻿code,name,note\r\nE1,"Rao, A","say ""hi"""\r\n\r\nE2,B,"two\nlines"\n');
    expect(parsed.headers).toEqual(["code", "name", "note"]);
    expect(parsed.rows).toEqual([
      { code: "E1", name: "Rao, A", note: 'say "hi"' },
      { code: "E2", name: "B", note: "two\nlines" },
    ]);
  });
  it("fills missing trailing cells and handles an empty file", () => {
    expect(parseCsv("a,b\n1").rows).toEqual([{ a: "1", b: "" }]);
    expect(parseCsv("")).toEqual({ headers: [], rows: [] });
  });
});
