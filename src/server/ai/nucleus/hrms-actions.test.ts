import { describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

vi.mock("server-only", () => ({}));
const recordAudit = vi.fn(async () => undefined);
vi.mock("@/server/platform/access", () => ({ recordAudit: (...args: unknown[]) => recordAudit(...(args as [])) }));

const { ACTION_HANDLERS, draftHrmsAction, executeHrmsAction, fieldsToValues } = await import("@/server/ai/nucleus/hrms-actions");
const { NUCLEUS_ACTIONS } = await import("@/lib/ai/nucleus-catalog");
const { HttpError } = await import("@/server/platform/http");

const accessWith = (permissions: string[]): Access => ({
  tenantId: "tenant-1",
  context: { actorUserId: "user-1", membershipId: "membership-1", tenantId: "tenant-1", employeeId: "employee-1", permissions, roles: ["employee"] },
});
const withLeave = accessWith(["employee.read", "leave.read"]);
const withoutLeave = accessWith(["employee.read"]);

const values = { employeeId: "11111111-2222-4333-8444-555555555555", leaveType: "CL", startsOn: "2026-12-10", endsOn: "2026-12-11" };
const confirmRequest = () =>
  new Request("http://localhost:3000/api/v1/ai/nucleus/actions", {
    method: "POST",
    headers: { cookie: "session=synthetic", "idempotency-key": "key-1", "x-request-id": "req-1", "sec-fetch-site": "same-origin" },
  });

describe("execute_hrms_action", () => {
  it("maps_every_catalog_action_to_an_existing_handler", () => {
    expect(NUCLEUS_ACTIONS.filter((action) => !ACTION_HANDLERS[action.path]).map((a) => a.name)).toEqual([]);
  });

  it("drafts_only_when_the_caller_holds_the_permission", () => {
    expect(draftHrmsAction(withoutLeave, "apply_leave", values)).toMatchObject({ status: "denied", reasonKey: "assistant.volt_action_denied" });
    expect(draftHrmsAction(withLeave, "apply_leave", values)).toEqual({ status: "draft", actionId: "apply_leave", args: values });
    expect(draftHrmsAction(withLeave, "apply_leave", { employeeId: values.employeeId })).toMatchObject({ status: "needs_more_info" });
    expect(draftHrmsAction(withLeave, "delete_everything", {})).toEqual({ status: "unknown", actionId: "delete_everything" });
  });

  it("denies_execution_without_permission_and_never_calls_the_handler", async () => {
    const handler = vi.fn(async () => new Response(null, { status: 201 }));
    const run = executeHrmsAction(withoutLeave, confirmRequest(), { action: "apply_leave", values }, { resolveHandler: async () => handler, audit: recordAudit });
    await expect(run).rejects.toBeInstanceOf(HttpError);
    await expect(executeHrmsAction(withoutLeave, confirmRequest(), { action: "apply_leave", values }, { resolveHandler: async () => handler, audit: recordAudit })).rejects.toMatchObject({ status: 403 });
    expect(handler).not.toHaveBeenCalled();
  });

  it("calls_the_owning_handler_with_the_caller_session_and_the_derived_body", async () => {
    recordAudit.mockClear();
    let forwarded: Request | null = null;
    const handler = vi.fn(async (request: Request) => {
      forwarded = request;
      return Response.json({ data: { id: "leave-1" } }, { status: 201 });
    });
    const response = await executeHrmsAction(withLeave, confirmRequest(), { action: "apply_leave", values }, { resolveHandler: async () => handler, audit: recordAudit });
    expect(response.status).toBe(201);
    expect(handler).toHaveBeenCalledTimes(1);
    const request = forwarded as unknown as Request;
    expect(new URL(request.url).pathname).toBe("/api/v1/leave-requests");
    expect(request.method).toBe("POST");
    expect(request.headers.get("cookie")).toBe("session=synthetic");
    expect(request.headers.get("idempotency-key")).toBe("key-1");
    await expect(request.json()).resolves.toEqual({ ...values, days: 2 });
    expect(recordAudit).toHaveBeenCalledWith(withLeave, expect.objectContaining({ action: "ai.action.execute", entityId: "apply_leave" }));
  });

  it("requires_an_idempotency_key_and_complete_values", async () => {
    const handler = vi.fn(async () => new Response(null, { status: 201 }));
    const noKey = new Request("http://localhost:3000/api/v1/ai/nucleus/actions", { method: "POST" });
    await expect(executeHrmsAction(withLeave, noKey, { action: "apply_leave", values }, { resolveHandler: async () => handler, audit: recordAudit })).rejects.toMatchObject({ status: 400 });
    await expect(executeHrmsAction(withLeave, confirmRequest(), { action: "apply_leave", values: { leaveType: "CL" } }, { resolveHandler: async () => handler, audit: recordAudit })).rejects.toMatchObject({ status: 400 });
    expect(handler).not.toHaveBeenCalled();
  });

  it("turns_model_field_pairs_into_values", () => {
    expect(fieldsToValues([{ name: "leaveType", value: "CL" }, { name: 3, value: "x" }, { name: "reason" }])).toEqual({ leaveType: "CL" });
  });
});
