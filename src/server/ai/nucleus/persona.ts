import "server-only";

import { sqlClient } from "@/lib/db";
import { greetingName } from "@/lib/ai/assistant-intents";
import { tenantTx, type Access } from "@/server/platform/access";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Persona = { firstName: string | null; fullName: string | null; greetingName: string | null };

/**
 * Who the assistant is talking to, for the greeting only: the caller's own linked employee record (first name, then
 * full name), else their sign-in account name. Reads only the caller's own rows, tenant-scoped through tenantTx.
 * A failed lookup degrades to the neutral greeting; it never blocks the conversation.
 */
export async function personaFor(access: Access): Promise<Persona> {
  const employeeId = access.context.employeeId && UUID.test(access.context.employeeId) ? access.context.employeeId : null;
  try {
    const [employees, users] = await tenantTx(access, [
      sqlClient`select first_name, last_name from employees where tenant_id = ${access.tenantId} and id = ${employeeId}::uuid limit 1`,
      sqlClient`select name from "user" where id = ${access.context.actorUserId} limit 1`,
    ]);
    const employee = (employees as Array<{ first_name: string | null; last_name: string | null }>)[0];
    const account = (users as Array<{ name: string | null }>)[0];
    const employeeFull = employee ? [employee.first_name, employee.last_name].filter(Boolean).join(" ").trim() : "";
    const accountName = account?.name?.trim() ?? "";
    const firstName = employee?.first_name?.trim() || accountName.split(/\s+/)[0] || null;
    const fullName = employeeFull || accountName || null;
    return { firstName, fullName, greetingName: greetingName({ firstName, fullName }) };
  } catch {
    return { firstName: null, fullName: null, greetingName: null };
  }
}
