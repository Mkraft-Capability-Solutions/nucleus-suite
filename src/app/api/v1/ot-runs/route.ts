import { createHash } from "node:crypto";
import { checkIdempotency, requireAccess, storeIdempotency } from "@/server/platform/access";
import { collection, fail, HttpError, ok, parsePagination, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { createRun, createRunSchema, listRuns } from "@/server/payroll/service";

export const dynamic = "force-dynamic";

/** Scope of an off-cycle overtime run in payroll_runs (RUN_TYPE_TO_SCOPE.off_cycle_overtime). */
const OT_SCOPE = "ot";

/**
 * Overtime runs are payroll runs of scope `ot` (run type off_cycle_overtime): the same engine, approvals and audit as
 * /api/v1/payroll-runs, filtered to overtime. GET needs payroll.read, POST payroll.run (enforced in the service);
 * POST takes an Idempotency-Key like the payroll-run create.
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = new URL(request.url).searchParams;
    const { page, pageSize } = parsePagination(params);
    const { items, total } = await listRuns(access, { period: params.get("period"), status: params.get("status"), scope: OT_SCOPE, page, pageSize });
    return collection({
      type: "payroll-run",
      items: (items as Array<{ id: string } & Record<string, unknown>>).map(({ id, ...rest }) => ({ id, version: 1, ...rest })),
      requestId,
      self: "/api/v1/ot-runs",
      nextCursor: page * pageSize < total ? Buffer.from(JSON.stringify({ page: page + 1 }), "utf8").toString("base64url") : null,
    });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const key = requireIdempotencyKey(request.headers);
    const body = await request.json().catch(() => null);
    const parsed = createRunSchema.safeParse(body && typeof body === "object" ? { ...body, runType: "off_cycle_overtime", scope: OT_SCOPE } : body);
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "A period (YYYY-MM) is required.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const fingerprint = createHash("sha256").update(JSON.stringify(parsed.data)).digest("hex");
    const prior = await checkIdempotency(access, "payroll.run_create", key, fingerprint);
    if (prior.outcome === "conflict") {
      throw new HttpError({ status: 409, code: "IDEMPOTENCY_KEY_REUSED", message: "This Idempotency-Key was already used with a different payload." });
    }
    const result = await createRun(access, parsed.data, requestId);
    await storeIdempotency(access, "payroll.run_create", key, fingerprint, 201, result.id);
    return ok({ type: "payroll-run", id: result.id, version: 1, attributes: result, requestId, self: `/api/v1/payroll-runs/${result.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
