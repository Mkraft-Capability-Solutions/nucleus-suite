import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";
import { REPORT_EXPORT_FORMATS, reportFiltersSchema } from "@/lib/reports/types";
import { exportReport, localeOrDefault } from "@/server/modules/reports/service";

export const dynamic = "force-dynamic";

const querySchema = z.object({ format: z.enum(REPORT_EXPORT_FORMATS), filters: z.string().max(2000).optional(), locale: z.string().max(10).optional() });

/** GET /api/v1/reports/{id}/export?format=csv|xlsx|pdf&filters=<json> : the same scoped rows as a run, as a file download. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const { id } = await params;
    const search = new URL(request.url).searchParams;
    const query = querySchema.safeParse({ format: search.get("format") ?? undefined, filters: search.get("filters") ?? undefined, locale: search.get("locale") ?? undefined });
    if (!query.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Choose a supported export format.", details: [{ field: "format", issue: "invalid_format" }] });
    let raw: unknown = {};
    try {
      raw = query.data.filters ? JSON.parse(query.data.filters) : {};
    } catch {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The report filters are not valid JSON.", details: [{ field: "filters", issue: "invalid_json" }] });
    }
    const filters = reportFiltersSchema.safeParse(raw);
    if (!filters.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "Check the report filters.", details: filters.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
    const file = await exportReport(access, id, query.data.format, filters.data, localeOrDefault(query.data.locale ?? null), requestId);
    return new NextResponse(file.body as BodyInit, {
      headers: { "content-type": file.contentType, "content-disposition": `attachment; filename="${file.fileName}"`, "cache-control": "no-store", "x-request-id": requestId },
    });
  } catch (error) {
    return fail(error, requestId);
  }
}
