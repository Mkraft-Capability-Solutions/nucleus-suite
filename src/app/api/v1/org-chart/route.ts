import { requireAccess, enforce, tenantTx } from "@/server/platform/access";
import { fail, ok, requestIdFrom } from "@/server/platform/http";
import { sqlClient } from "@/lib/db";
import { departmentNameSql, locationNameSql } from "@/server/organization/org-labels";


export const dynamic = "force-dynamic";

type OrgNode = {
  id: string;
  employeeCode: string;
  firstName: string;
  lastName: string;
  designation: string;
  department: string;
  location: string;
  /** Names from the tenant's department / location masters (the stored value when no master matches). */
  departmentName: string | null;
  locationName: string | null;
  status: string;
  managerId: string | null;
  children?: OrgNode[];
};

export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    enforce(access.context, "employee.read", { tenantId: access.tenantId });

    const params = new URL(request.url).searchParams;
    const rootId = params.get("rootId"); // optional: get subtree from specific employee

    // Fetch all active employees with manager relationships
    const [rows] = await tenantTx(access, [
      sqlClient`
        select e.id, e.employee_code, e.first_name, e.last_name, e.designation, e.department, e.location,
               ${sqlClient.unsafe(departmentNameSql("e"))} as department_name, ${sqlClient.unsafe(locationNameSql("e"))} as location_name,
               e.status, e.manager_employee_id
        from employees e
        where e.tenant_id = ${access.tenantId}
          and e.status in ('active', 'probation')
          ${rootId ? sqlClient`and (e.id = ${rootId} or e.manager_employee_id = ${rootId})` : sqlClient``}
        order by e.employee_code asc
      `,
    ]);

    const employees = rows as Array<{
      id: string; employee_code: string; first_name: string; last_name: string;
      designation: string; department: string; location: string; department_name: string | null; location_name: string | null; status: string;
      manager_employee_id: string | null;
    }>;

    // Build tree structure
    const nodeMap = new Map<string, OrgNode>();
    for (const emp of employees) {
      nodeMap.set(emp.id, {
        id: emp.id,
        employeeCode: emp.employee_code,
        firstName: emp.first_name,
        lastName: emp.last_name,
        designation: emp.designation,
        department: emp.department,
        location: emp.location,
        departmentName: emp.department_name,
        locationName: emp.location_name,
        status: emp.status,
        managerId: emp.manager_employee_id,
        children: [],
      });
    }

    // Link children to parents
    const roots: OrgNode[] = [];
    for (const [, node] of nodeMap) {
      if (node.managerId && nodeMap.has(node.managerId)) {
        nodeMap.get(node.managerId)!.children!.push(node);
      } else {
        roots.push(node);
      }
    }

    // If rootId specified, return just that subtree
    if (rootId && nodeMap.has(rootId)) {
      return ok({ type: "org-chart", id: "org-chart", version: 1, attributes: { root: nodeMap.get(rootId), totalNodes: nodeMap.size }, requestId, self: "/api/v1/org-chart" });
    }

    return ok({
      type: "org-chart",
      id: "org-chart",
      version: 1,
      attributes: {
        roots,
        totalNodes: nodeMap.size,
        departments: [...new Set(employees.map((e) => e.department_name ?? e.department))].sort(),
        locations: [...new Set(employees.map((e) => e.location_name ?? e.location))].sort(),
      },
      requestId,
      self: "/api/v1/org-chart",
    });
  } catch (error) {
    return fail(error, requestId);
  }
}
