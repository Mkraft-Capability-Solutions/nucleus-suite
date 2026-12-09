import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, requestIdFrom } from "@/server/platform/http";
import { careerMovementSchema, listCareerMovements, recordCareerMovement } from "@/server/modules/career-movements/career-movements";

export const dynamic = "force-dynamic";

/** Employee career lifecycle across the group's companies, industries and plants. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const employeeId = new URL(request.url).searchParams.get("employeeId");
    if (employeeId && !/^[0-9a-f-]{36}$/i.test(employeeId)) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "employeeId must be a UUID." });
    }
    const register = await listCareerMovements(access, { employeeId });
    return NextResponse.json({ data: register, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** Record the next stint; the current one is closed the day before it starts. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const parsed = careerMovementSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The career movement is invalid.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const result = await recordCareerMovement(access, parsed.data, requestId);
    return ok({ type: "career-movement", id: result.id, version: 1, attributes: result, requestId, self: `/api/v1/career-movements?employeeId=${result.employeeId}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
