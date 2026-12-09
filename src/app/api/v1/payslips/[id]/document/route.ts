import { requireAccess } from "@/server/platform/access";
import { fail, ok, requestIdFrom } from "@/server/platform/http";
import { getPayslipDocument } from "@/server/payroll/payslip-document";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/payslips/:id/document — the printable payslip: header (employer, employee, period, regime, payment
 * mode), ordered earnings and deductions with their calculation basis, and totals. Scoped like the payslip detail:
 * payroll.read sees the tenant's payslips, everyone else only their own (another employee's payslip answers 404).
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const { id } = await params;
    const document = await getPayslipDocument(access, id);
    return ok({ type: "payslip-document", id: document.id, version: document.version, attributes: { ...document }, requestId, self: `/api/v1/payslips/${document.id}/document` });
  } catch (error) {
    return fail(error, requestId);
  }
}
