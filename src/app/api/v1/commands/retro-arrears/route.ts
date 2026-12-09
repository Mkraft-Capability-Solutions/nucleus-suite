import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, requestIdFrom } from "@/server/platform/http";
import { arrearEntrySchema, arrearInput, listPayrollInputs, upsertPayrollInput } from "@/server/payroll/service";

export const dynamic = "force-dynamic";

/**
 * Retro arrears are the `arrear` payroll inputs (payroll_inputs, component `arrear`) of the payroll service: no table of
 * their own, so a back-dated pay difference is paid by the next run and a locked run is never edited.
 * GET needs payroll.read, POST payroll.run (enforced in the service). POST is an upsert per employee + month, so a retry
 * with the same body is safe.
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = new URL(request.url).searchParams;
    const rows = await listPayrollInputs(access, { employeeId: params.get("employeeId"), period: params.get("month"), component: "arrear" });
    return NextResponse.json({ data: rows, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const parsed = arrearEntrySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "An employee, the original month (YYYY-MM), a positive amount and a reason are required.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const result = await upsertPayrollInput(access, arrearInput(parsed.data), requestId);
    return ok({ type: "retro-arrear", id: result.id, version: 1, attributes: result, requestId, self: "/api/v1/commands/retro-arrears" });
  } catch (error) {
    return fail(error, requestId);
  }
}
