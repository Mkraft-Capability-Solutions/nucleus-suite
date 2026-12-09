import { describe, expect, it } from "vitest";
import { allocate } from "./domains";
import { classify, deleteOrder, type ForeignKey } from "./fk-order";
import { parseDemoOptions } from "./options";
import { renderPdf } from "./pdf";
import { fullNameKey, NamePicker } from "./picker";
import { ReportBuilder } from "./report";
import { gradeLadder } from "./seed";

const fk = (child: string, parent: string): ForeignKey => ({ name: `${child}_${parent}`, child, parent, childColumns: ["x"], parentColumns: ["id"], nullable: false, onDelete: "a" });

describe("name picker", () => {
  it("never repeats a full name and is deterministic", () => {
    const a = new NamePicker("t1", "b1", ["Aarav Sharma"]);
    const b = new NamePicker("t1", "b1", ["Aarav Sharma"]);
    const names = Array.from({ length: 400 }, (_, i) => a.next(i, "in", a.gender(i, 0.5)));
    const again = Array.from({ length: 400 }, (_, i) => b.next(i, "in", b.gender(i, 0.5)));
    const keys = names.map((n) => fullNameKey(n.first, n.last));
    expect(new Set(keys).size).toBe(400);
    expect(keys).not.toContain("aarav sharma");
    expect(again).toEqual(names);
  });
  it("respects the gender ratio extremes", () => {
    const p = new NamePicker("t", "b");
    expect(Array.from({ length: 50 }, (_, i) => p.gender(i, 1)).every((g) => g === "female")).toBe(true);
    expect(Array.from({ length: 50 }, (_, i) => p.gender(i, 0)).every((g) => g === "male")).toBe(true);
  });
  it("changes with the batch", () => {
    const x = new NamePicker("t", "b1").next(0, "gb", "male");
    const ys = Array.from({ length: 5 }, (_, i) => new NamePicker("t", `b${i + 2}`).next(0, "gb", "male"));
    expect(ys.some((y) => y.first !== x.first || y.last !== x.last)).toBe(true);
  });
});

describe("options", () => {
  it("applies defaults", () => {
    const o = parseDemoOptions({ mode: "seed", scope: { kind: "tenant", tenantSlug: "mkraft" } });
    expect(o.dryRun).toBe(true);
    expect(o.headcount).toBe(150);
    expect(o.countries).toEqual(["in"]);
  });
  it("requires confirm for an applied transactional clean", () => {
    const base = { mode: "clean-transactional", scope: { kind: "tenant", tenantSlug: "mkraft" }, dryRun: false };
    expect(() => parseDemoOptions(base)).toThrow();
    expect(() => parseDemoOptions({ ...base, confirm: "other" })).toThrow();
    expect(parseDemoOptions({ ...base, confirm: "mkraft" }).confirm).toBe("mkraft");
  });
  it("requires ALL for scope all and refuses seeding all tenants", () => {
    expect(() => parseDemoOptions({ mode: "clean-demo", scope: { kind: "all" }, dryRun: false, confirm: "mkraft" })).toThrow();
    expect(parseDemoOptions({ mode: "clean-demo", scope: { kind: "all" }, dryRun: false, confirm: "ALL" }).scope.kind).toBe("all");
    expect(() => parseDemoOptions({ mode: "seed", scope: { kind: "all" } })).toThrow();
  });
  it("accepts a new legal entity name and rejects a blank one", () => {
    const base = { mode: "seed", scope: { kind: "tenant", tenantSlug: "m" } };
    expect(parseDemoOptions({ ...base, newLegalEntityName: " Acme Labs " }).newLegalEntityName).toBe("Acme Labs");
    expect(() => parseDemoOptions({ ...base, newLegalEntityName: " " })).toThrow();
  });
  it("validates legal entity scope, countries and manual rates", () => {
    expect(() => parseDemoOptions({ mode: "clean-demo", scope: { kind: "legal_entity", tenantSlug: "m", legalEntityId: "nope" } })).toThrow();
    expect(() => parseDemoOptions({ mode: "seed", scope: { kind: "tenant", tenantSlug: "m" }, countries: ["xx"] })).toThrow();
    expect(() => parseDemoOptions({ mode: "seed", scope: { kind: "tenant", tenantSlug: "m" }, multiCurrency: { enabled: true, currencies: ["AED"], fxSource: "manual" } })).toThrow();
  });
});

describe("FK ordering", () => {
  it("deletes children before parents", () => {
    const order = deleteOrder(["employees", "leave_requests", "leave_request_days", "people"],
      [fk("leave_request_days", "leave_requests"), fk("leave_requests", "employees"), fk("employees", "people"), fk("employees", "employees")]);
    expect(order.indexOf("leave_request_days")).toBeLessThan(order.indexOf("leave_requests"));
    expect(order.indexOf("leave_requests")).toBeLessThan(order.indexOf("employees"));
    expect(order.indexOf("employees")).toBeLessThan(order.indexOf("people"));
  });
  it("keeps every table when a cycle exists", () => {
    expect(deleteOrder(["a", "b", "c"], [fk("a", "b"), fk("b", "a")]).sort()).toEqual(["a", "b", "c"]);
  });
  it("classifies master and transactional tables", () => {
    expect(classify("leave_types")).toBe("master");
    expect(classify("leave_requests")).toBe("transactional");
    expect(classify("employees")).toBe("employees");
    expect(classify("audit_events")).toBe("never");
  });
});

describe("report and helpers", () => {
  it("builds per-table deltas and caps the sample", () => {
    const r = new ReportBuilder({ batchId: "b", mode: "seed", scope: { kind: "tenant", tenantSlug: "t" }, dryRun: true, startedAt: "2026-01-01T00:00:00.000Z", actor: "cli", tenant: "t" });
    r.delta(new Map([["employees", 9], ["alerts", 5]]), new Map([["employees", 150], ["alerts", 2], ["people", 141]]));
    r.sample = Array.from({ length: 15 }, (_, i) => ({ name: `n${i}`, department: "d", entity: "e", currency: "INR", expat: false }));
    const out = r.build(new Date("2026-01-01T00:01:00.000Z"));
    expect(out.perTable.find((p) => p.table === "employees")).toMatchObject({ created: 141, deleted: 0 });
    expect(out.perTable.find((p) => p.table === "alerts")).toMatchObject({ created: 0, deleted: 3 });
    expect(out.sample).toHaveLength(10);
    expect(out.finishedAt).toBe("2026-01-01T00:01:00.000Z");
  });
  it("allocates exactly", () => {
    expect(allocate(141, [4, 5, 40, 10]).reduce((s, n) => s + n, 0)).toBe(141);
    expect(allocate(7, [0.04, 0.1, 0.2, 0.36, 0.3]).reduce((s, n) => s + n, 0)).toBe(7);
  });
  it("orders grades most senior first", () => {
    expect(gradeLadder(["G3", "G7", "G5"])).toEqual(["G7", "G5", "G3"]);
    expect(gradeLadder(["C", "A", "B", "-"])).toEqual(["A", "B", "C"]);
  });
  it("renders a small valid PDF", () => {
    const pdf = renderPdf("Offer letter - Müller", [{ text: "Hello (world)" }]);
    expect(pdf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(pdf.toString("latin1")).toContain("%%EOF");
    expect(pdf.length).toBeLessThan(4096);
  });
});
