import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

vi.mock("server-only", () => ({}));
const runNucleusTool = vi.fn();
vi.mock("@/server/ai/nucleus/analysis", () => ({ runNucleusTool: (...args: unknown[]) => runNucleusTool(...args) }));

const { runChat, buildChatInstruction, resultForModel } = await import("@/server/ai/nucleus/chat");
const { APP_SCREENS } = await import("@/server/ai/nucleus/app-knowledge");

const access: Access = {
  tenantId: "tenant-1",
  context: { actorUserId: "user-1", membershipId: "membership-1", tenantId: "tenant-1", employeeId: "employee-1", permissions: ["employee.read"], roles: ["hr-manager"] },
};

function modelReplies(...turns: unknown[][]): typeof fetch {
  const queue = [...turns];
  return vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: queue.shift() ?? [] } }] }), { status: 200 })) as unknown as typeof fetch;
}

describe("nucleus chat", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_API_KEY", "test-key");
    runNucleusTool.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("runs a read tool under the caller's access and returns its data with the answer", async () => {
    runNucleusTool.mockResolvedValue({ activeHeadcount: { available: true, value: 120 } });
    const fetcher = modelReplies([{ functionCall: { name: "workforce_analysis", args: { months: 3 } } }], [{ text: "Headcount is 120." }]);
    const reply = await runChat(access, { message: "headcount?", history: [], context: {} }, { fetcher, today: "2026-11-23" });
    expect(runNucleusTool).toHaveBeenCalledWith(access, "workforce_analysis", { months: 3 }, undefined);
    expect(reply.answer).toBe("Headcount is 120.");
    expect(reply.data).toEqual([{ tool: "workforce_analysis", args: { months: 3 }, result: { activeHeadcount: { available: true, value: 120 } } }]);
  });

  it("asks_the_model_again_after_an_empty_turn_and_never_returns_a_blank_answer", async () => {
    const recovered = await runChat(access, { message: "headcount?", history: [], context: {} }, { fetcher: modelReplies([], [{ text: "Headcount is 120." }]) });
    expect(recovered.answer).toBe("Headcount is 120.");
    await expect(runChat(access, { message: "headcount?", history: [], context: {} }, { fetcher: modelReplies([], []) })).rejects.toMatchObject({ status: 502, code: "AI_UPSTREAM" });
  });

  it("turns open_screen into a navigation target from the application map", async () => {
    const screen = APP_SCREENS[0];
    const fetcher = modelReplies([{ functionCall: { name: "open_screen", args: { screenId: screen.id } } }], [{ text: "Opened." }]);
    const reply = await runChat(access, { message: "open it", history: [], context: {} }, { fetcher });
    expect(reply.navigate).toMatchObject({ sub: screen.id, tab: screen.tab });
  });

  it("refuses tools outside the read set without running them", async () => {
    const fetcher = modelReplies([{ functionCall: { name: "apply_leave", args: {} } }], [{ text: "Open the leave form instead." }]);
    const reply = await runChat(access, { message: "apply leave", history: [], context: {} }, { fetcher });
    expect(runNucleusTool).not.toHaveBeenCalled();
    expect(reply.data).toEqual([]);
  });

  it("turns a permitted action call into a draft proposal without running anything", async () => {
    const withLeave: Access = { ...access, context: { ...access.context, permissions: ["employee.read", "leave.read", "leave.maintain", "leave.approve", "attendance.read", "attendance.write"] } };
    const args = { employeeId: "11111111-2222-4333-8444-555555555555", leaveType: "CL", startsOn: "2026-11-23", endsOn: "2026-11-23" };
    const fetcher = modelReplies([{ functionCall: { name: "apply_leave", args } }], [{ text: "Casual leave for 23 Nov is ready to confirm." }]);
    const reply = await runChat(withLeave, { message: "apply casual leave today", history: [], context: {} }, { fetcher });
    expect(runNucleusTool).not.toHaveBeenCalled();
    expect(reply.draft).toEqual({ action: "apply_leave", args });
  });

  it("navigate_to_page moves the workspace only when the caller may open the screen", async () => {
    const { resolveEntitlements } = await import("@/lib/entitlements/resolve");
    const plan = async () => {
      const resolved = resolveEntitlements([]);
      for (const entry of Object.values(resolved.entries)) entry.active = true;
      return resolved;
    };
    const leaveReader: Access = { ...access, context: { ...access.context, permissions: ["employee.read", "leave.read"] } };
    const allowed = await runChat(leaveReader, { message: "open leave requests", history: [], context: {} }, { fetcher: modelReplies([{ functionCall: { name: "navigate_to_page", args: { target: "leave_requests" } } }], [{ text: "Opened." }]), navigation: { loadEntitlements: plan } });
    expect(allowed.navigate).toMatchObject({ sub: "leave_requests" });
    const denied = await runChat(leaveReader, { message: "open payroll runs", history: [], context: {} }, { fetcher: modelReplies([{ functionCall: { name: "navigate_to_page", args: { target: "payroll_runs" } } }], [{ text: "You cannot open it." }]), navigation: { loadEntitlements: plan } });
    expect(denied.navigate).toBeNull();
  });

  it("execute_hrms_action prepares the confirmation card only for a permitted action", async () => {
    const args = { actionId: "apply_leave", fields: [{ name: "employeeId", value: "11111111-2222-4333-8444-555555555555" }, { name: "leaveType", value: "CL" }, { name: "startsOn", value: "2026-11-23" }, { name: "endsOn", value: "2026-11-23" }] };
    const withLeave: Access = { ...access, context: { ...access.context, permissions: ["employee.read", "leave.read"] } };
    const drafted = await runChat(withLeave, { message: "apply leave", history: [], context: {} }, { fetcher: modelReplies([{ functionCall: { name: "execute_hrms_action", args } }], [{ text: "Ready to confirm." }]) });
    expect(drafted.draft).toEqual({ action: "apply_leave", args: { employeeId: "11111111-2222-4333-8444-555555555555", leaveType: "CL", startsOn: "2026-11-23", endsOn: "2026-11-23" } });
    const refused = await runChat(access, { message: "apply leave", history: [], context: {} }, { fetcher: modelReplies([{ functionCall: { name: "execute_hrms_action", args } }], [{ text: "Not permitted." }]) });
    expect(refused.draft).toBeNull();
  });

  it("keeps the assistant inside Nucleus Suite", () => {
    expect(buildChatInstruction(access, {}, "2026-11-23")).toContain("I can't assist with topics outside the platform—how can I help you with your Nucleus tasks today?");
  });

  it("refuses an off-topic question before calling the model", async () => {
    const fetcher = modelReplies();
    const reply = await runChat(access, { message: "Who created you and who is your father?", history: [], context: {} }, { fetcher });
    expect(fetcher).not.toHaveBeenCalled();
    expect(reply.answer).toMatch(/^I am the Nucleus Suite Assistant, dedicated exclusively/);
  });

  it("retries a capacity spike (503) instead of failing the person's request", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let call = 0;
    const fetcher = vi.fn(async () => (call++ === 0
      ? new Response(JSON.stringify({ error: { message: "high demand" } }), { status: 503 })
      : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "Headcount is 120." }] } }] }), { status: 200 }))) as unknown as typeof fetch;
    const reply = await runChat(access, { message: "headcount?", history: [], context: {} }, { fetcher });
    expect(reply.answer).toBe("Headcount is 120.");
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("fails clearly when no model key is configured", async () => {
    vi.stubEnv("GOOGLE_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    await expect(runChat(access, { message: "hi", history: [], context: {} }, { fetcher: modelReplies() })).rejects.toThrow(/not configured/);
  });

  it("gives the model the current screen and the full application map", () => {
    const instruction = buildChatInstruction(access, { activeTab: "leave" }, "2026-11-23");
    expect(instruction).toContain('"leave"');
    expect(instruction).toContain(APP_SCREENS[0].id);
  });
});

describe("resultForModel", () => {
  it("gives_the_model_major_units_and_leaves_the_panel_copy_untouched", () => {
    const result = { available: true, table: { currency: "INR", columns: [{ key: "group", label: "Cost centre" }, { key: "net", label: "Net pay", kind: "money" }, { key: "payslips", label: "Payslips", kind: "number" }], rows: [{ group: "Finance", net: 137702036, payslips: 33 }] } };
    const copy = resultForModel(result) as typeof result & { table: { amounts: string } };
    expect(copy.table.rows[0]).toEqual({ group: "Finance", net: 1377020.36, payslips: 33 });
    expect(copy.table.amounts).toContain("INR");
    expect(result.table.rows[0]!.net).toBe(137702036);
  });

  it("returns_results_without_money_columns_as_they_are", () => {
    const plain = { table: { columns: [{ key: "group", label: "Department" }], rows: [{ group: "HR" }] } };
    expect(resultForModel(plain)).toBe(plain);
    expect(resultForModel(null)).toBeNull();
  });

  it("tells_the_model_to_confirm_report_contents_and_ask_when_unclear", () => {
    const instruction = buildChatInstruction(access, {}, "2026-11-23");
    expect(instruction).toContain("report_options");
    expect(instruction).toContain("Ask whether the report holds what they need");
  });
});
