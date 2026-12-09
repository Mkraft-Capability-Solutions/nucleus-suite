import { fromMinorUnits } from "@/lib/currencies";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, requestIdFrom } from "@/server/platform/http";
import { getEmployee, updatePerson, updatePersonSchema, resolveEmployeeRef } from "@/server/organization/service";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const id = await resolveEmployeeRef(access, (await params).id);
    const item = await getEmployee(access, id);
    return ok({
      type: "employee",
      id: item.id,
      version: item.version,
      attributes: {
        employeeCode: item.employee_code,
        firstName: item.first_name,
        lastName: item.last_name,
        workEmail: item.work_email,
        designation: item.designation,
        department: item.department,
        location: item.location,
        category: item.category,
        status: item.status,
        joiningDate: item.joining_date,
        basicSalary: item.basic_salary_minor === null ? null : { amount: fromMinorUnits(item.basic_salary_minor, item.currency), minor: item.basic_salary_minor, currency: item.currency },
        salaryMasked: item.salaryMasked,
        currency: item.currency,
        metadata: item.metadata || {},
        details: item.metadata || {},
        identity: {
          dateOfBirth: item.date_of_birth ?? null,
          panLast4: item.pan_last4 ?? null,
          aadhaarLast4: item.aadhaar_last4 ?? null,
          uan: item.uan ?? null,
          esicNumber: item.esic_number ?? null,
          bankName: item.bank_name ?? null,
          bankIfsc: item.bank_ifsc ?? null,
          bankAccountLast4: item.bank_account_last4 ?? null,
          emergencyContactName: item.emergency_contact_name ?? null,
          emergencyContactPhone: item.emergency_contact_phone ?? null,
          emergencyContactRelation: item.emergency_contact_relation ?? null,
          workerCategory: item.worker_category ?? null,
          otEligibility: item.ot_eligibility ?? null,
          hasRestDays: item.has_rest_days ?? null,
          probationEndDate: item.probation_end_date ?? null,
          costCenter: item.cost_center ?? null,
          gender: item.gender ?? null,
          nationality: item.nationality ?? null,
          bloodGroup: item.blood_group ?? null,
          maritalStatus: item.marital_status ?? null,
          legalEntityName: item.legal_entity_name ?? null,
          shiftName: item.shift_name ?? null,
          personalEmail: item.contacts?.personal_email ?? null,
          mobile: item.contacts?.mobile ?? null,
          alternateMobile: item.contacts?.alternate_mobile ?? null,
          presentAddress: item.contacts?.current_address ?? null,
          permanentAddress: item.contacts?.permanent_address ?? null,
          activeLoans: item.active_loans ?? null,
        },
      },
      requestId,
      self: `/api/v1/people/${item.id}`,
    });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const id = await resolveEmployeeRef(access, (await params).id);
    const rawJson = await request.json().catch(() => null);
    const sanitized = rawJson && typeof rawJson === "object"
      ? Object.fromEntries(
          Object.entries(rawJson).map(([k, v]) => [
            k,
            typeof v === "string" && v.trim() === "" ? undefined : v,
          ])
        )
      : rawJson;
    const parsed = updatePersonSchema.safeParse(sanitized);
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The employee update payload is invalid.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const updated = await updatePerson(access, id, parsed.data, requestId);
    return ok({
      type: "employee",
      id: updated.id,
      version: 1,
      attributes: updated,
      requestId,
      self: `/api/v1/people/${updated.id}`,
    });
  } catch (error) {
    return fail(error, requestId);
  }
}

