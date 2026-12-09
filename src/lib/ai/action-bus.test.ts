import { describe, expect, it, vi } from "vitest";

describe("assistant action bus", () => {
  it("navigates, holds values for the target screen and hands them over once", async () => {
    const events: Array<{ type: string; detail: unknown }> = [];
    vi.stubGlobal("window", { dispatchEvent: (e: CustomEvent) => events.push({ type: e.type, detail: e.detail }) });
    vi.stubGlobal("CustomEvent", class { type: string; detail: unknown; constructor(type: string, init: { detail: unknown }) { this.type = type; this.detail = init.detail; } });
    const { publishNavigateAndFill, claimNavigateAndFill } = await import("@/lib/ai/action-bus");
    publishNavigateAndFill("gate_passes", { reason: "Client visit", hours: 2, nested: { no: true } });
    expect(events.map((e) => e.type)).toEqual(["nucleus:navigate_tab", "nucleus:assistant_action"]);
    expect(claimNavigateAndFill("leave_requests")).toBeNull();
    expect(claimNavigateAndFill("gate_passes")).toEqual({ reason: "Client visit", hours: 2 });
    expect(claimNavigateAndFill("gate_passes")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("maps values onto form fields by key or label", async () => {
    const { valuesForFields } = await import("@/lib/ai/action-bus");
    expect(valuesForFields([{ key: "employeeId", label: "Employee" }, { key: "visit_reason", label: "Reason" }], { employee_id: "e1", reason: "Audit", unknown: 1 }))
      .toEqual({ employeeId: "e1", visit_reason: "Audit" });
  });
});
