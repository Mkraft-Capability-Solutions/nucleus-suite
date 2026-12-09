import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";
import { employeeSkills } from "@/server/skills/service";
import { employeeOrSelf } from "@/server/platform/query-defaults";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const employeeId = employeeOrSelf(access, new URL(request.url).searchParams.get("employeeId"));
    if (!employeeId) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "An employeeId is required." });
    const skills = await employeeSkills(access, employeeId);
    return NextResponse.json({ data: skills, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
