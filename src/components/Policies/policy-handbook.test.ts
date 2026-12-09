import { describe, expect, it } from "vitest";
import { coverage, groupByStatus, highlightParts, matchesQuery, type PolicyRow } from "./policy-handbook";

const row = (id: string, status: PolicyRow["status"], policy = `Policy ${id}`): PolicyRow => ({
  id, policy, policy_code: `REF-${id}`, policy_version: "1", audience: "All staff", published_from: null, due_on: null,
  audience_count: 4, acknowledged_count: 1, acknowledged_on: null, status,
});

describe("policy handbook helpers", () => {
  it("groups the contents with overdue and pending first and drops empty groups", () => {
    const groups = groupByStatus([row("a", "acknowledged"), row("b", "overdue"), row("c", "pending_acknowledgement"), row("d", "overdue")]);
    expect(groups.map((g) => g.status)).toEqual(["overdue", "pending_acknowledgement", "acknowledged"]);
    expect(groups[0]?.rows.map((r) => r.id)).toEqual(["b", "d"]);
  });

  it("matches name, reference and audience case-insensitively", () => {
    expect(matchesQuery(row("a", "published", "Travel policy"), "TRAVEL")).toBe(true);
    expect(matchesQuery(row("a", "published"), "ref-a")).toBe(true);
    expect(matchesQuery(row("a", "published"), "staff")).toBe(true);
    expect(matchesQuery(row("a", "published"), "payroll")).toBe(false);
    expect(matchesQuery(row("a", "published"), "  ")).toBe(true);
  });

  it("splits a title into highlighted parts", () => {
    expect(highlightParts("Leave and leave encashment", "leave")).toEqual([
      { text: "Leave", hit: true }, { text: " and ", hit: false }, { text: "leave", hit: true }, { text: " encashment", hit: false },
    ]);
    expect(highlightParts("Code", "")).toEqual([{ text: "Code", hit: false }]);
  });

  it("computes coverage and guards an empty audience", () => {
    expect(coverage({ acknowledged_count: 1, audience_count: 4 })).toBe(0.25);
    expect(coverage({ acknowledged_count: 3, audience_count: 0 })).toBe(0);
  });
});
