import "server-only";
import { z } from "zod";
import { recordAudit, type Access } from "@/server/platform/access";
import { HttpError, requireIdempotencyKey } from "@/server/platform/http";
import { findAction, nucleusActionsFor, validateDraft, type NucleusAction } from "@/lib/ai/nucleus-catalog";
import { findKbAction } from "@/lib/ai/kb";

/**
 * execute_hrms_action: the canonical action ids of the Nucleus action catalog, mapped onto the existing /api/v1
 * route handlers.
 *
 *  - draftHrmsAction (model tool, text chat): permission pre-check + validation → a draft proposal for the existing
 *    confirmation card (ChatReply.draft → proposeDraft → DraftCard). It never writes.
 *  - executeHrmsAction (POST /api/v1/ai/nucleus/actions, called by the card's confirm button): re-checks the
 *    permission and the values, then calls the owning route handler in-process with the caller's own request headers
 *    (session cookie, tenant selection, Idempotency-Key), so the handler's own requireAccess, RBAC, validation,
 *    idempotency and audit apply unchanged. The assistant never gains a privilege the person does not hold.
 */

export type RouteHandler = (request: Request) => Promise<Response>;

/** Action path → the POST handler that owns it. Every catalog action must have one (enforced by a test). */
export const ACTION_HANDLERS: Readonly<Record<string, () => Promise<RouteHandler>>> = {
  "/api/v1/leave-requests": async () => (await import("@/app/api/v1/leave-requests/route")).POST,
  "/api/v1/attendance/punches": async () => (await import("@/app/api/v1/attendance/punches/route")).POST,
  "/api/v1/regularizations": async () => (await import("@/app/api/v1/regularizations/route")).POST,
  "/api/v1/operations/travel": async () => {
    const { operationalMutation } = await import("@/server/workflows/operational-route");
    return (request: Request) => operationalMutation(request, "travel", "create");
  },
};

/** Headers carried from the confirming request to the handler: identity, tenant selection, tracing, idempotency. */
const FORWARDED_HEADERS = ["cookie", "authorization", "x-request-id", "accept-language", "origin", "referer", "sec-fetch-site", "user-agent"] as const;

const scalar = z.union([z.string().max(500), z.number(), z.boolean()]);
export const executeActionSchema = z.object({
  action: z.string().trim().min(1).max(80),
  values: z.record(z.string().max(80), scalar).default({}),
});
export type ExecuteActionInput = z.infer<typeof executeActionSchema>;

export type ActionDenial = { status: "denied"; reasonKey: string; actionId: string; requiredPermissions: readonly (readonly string[])[] | null };
export type DraftOutcome =
  | { status: "draft"; actionId: string; args: Record<string, unknown> }
  | { status: "needs_more_info"; actionId: string; missing: Array<{ field: string; label: string }> }
  | { status: "unknown"; actionId: string }
  | ActionDenial;

/** Locale keys (assistant namespace) for refusals. */
export const ACTION_MESSAGE_KEYS = { denied: "volt_action_denied", unknown: "volt_action_unknown" } as const;

function permittedAction(access: Access, actionId: string): NucleusAction | null {
  return nucleusActionsFor(access.context.permissions).find((action) => action.name === actionId) ?? null;
}

const denial = (actionId: string): ActionDenial => ({
  status: "denied",
  reasonKey: `assistant.${ACTION_MESSAGE_KEYS.denied}`,
  actionId,
  requiredPermissions: findKbAction(actionId)?.requiredPermissions ?? null,
});

/** `fields: [{ name, value }]` (model tool shape) → a plain value map, bounded. */
export function fieldsToValues(fields: unknown): Record<string, string> {
  const pairs = Array.isArray(fields) ? (fields as Array<{ name?: unknown; value?: unknown }>) : [];
  return Object.fromEntries(
    pairs
      .filter((field) => typeof field.name === "string" && field.value !== undefined && field.value !== null)
      .slice(0, 40)
      .map((field) => [String(field.name), String(field.value).slice(0, 500)]),
  );
}

/** Model-side step: never writes. Denies when the caller lacks the action's permission. */
export function draftHrmsAction(access: Access, actionId: string, values: Record<string, unknown>): DraftOutcome {
  if (!findAction(actionId)) return { status: "unknown", actionId };
  const action = permittedAction(access, actionId);
  if (!action) return denial(actionId);
  const checked = validateDraft(action, values);
  if (checked.missing.length > 0) return { status: "needs_more_info", actionId, missing: checked.missing };
  return { status: "draft", actionId, args: values };
}

export type ExecuteDeps = {
  resolveHandler?: (action: NucleusAction) => Promise<RouteHandler>;
  audit?: typeof recordAudit;
  requestId?: string;
};

async function defaultHandler(action: NucleusAction): Promise<RouteHandler> {
  const load = ACTION_HANDLERS[action.path];
  if (!load) throw new HttpError({ status: 501, code: "AI_ACTION_UNAVAILABLE", message: "This action cannot be run from the assistant." });
  return load();
}

function forwardedRequest(original: Request, action: NucleusAction, body: Record<string, unknown>, idempotencyKey: string): Request {
  const headers = new Headers({ "content-type": "application/json", "idempotency-key": idempotencyKey });
  for (const name of FORWARDED_HEADERS) {
    const value = original.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Request(new URL(action.path, original.url), { method: action.method, headers, body: JSON.stringify(body) });
}

/** Confirmed execution: re-check, then run the owning handler as the caller. Returns the handler's own response. */
export async function executeHrmsAction(access: Access, request: Request, input: ExecuteActionInput, deps: ExecuteDeps = {}): Promise<Response> {
  const idempotencyKey = requireIdempotencyKey(request.headers);
  if (!findAction(input.action)) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Unknown assistant action.", details: [{ field: "action", issue: "unknown", messageKey: `assistant.${ACTION_MESSAGE_KEYS.unknown}` }] });
  }
  const action = permittedAction(access, input.action);
  if (!action) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This action is not permitted for the current role.", details: [{ field: "action", issue: "forbidden", messageKey: `assistant.${ACTION_MESSAGE_KEYS.denied}` }] });
  }
  const checked = validateDraft(action, input.values);
  if (checked.missing.length > 0) {
    throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The action is missing required values.", details: checked.missing.map((m) => ({ field: m.field, issue: "missing" })) });
  }
  const handler = await (deps.resolveHandler ?? defaultHandler)(action);
  const response = await handler(forwardedRequest(request, action, checked.body, idempotencyKey));
  await (deps.audit ?? recordAudit)(access, {
    action: "ai.action.execute",
    entityType: "assistant_action",
    entityId: action.name,
    after: { status: response.status, path: action.path },
    requestId: deps.requestId,
  });
  return response;
}
