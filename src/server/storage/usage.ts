import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";
import { storageLimits } from "./config";
import { quotaReport, type QuotaReport, type QuotaUsage } from "./quota";

type Row = { employee_bytes: string | number | null; tenant_bytes: string | number | null };

/**
 * Bytes currently held (purged versions excluded) for one employee and for the tenant, from metadata only.
 * Only versions that still hold a file count: a document drawn when it is opened keeps its metadata but uses no storage.
 */
export async function loadUsage(access: Access, employeeId: string): Promise<QuotaUsage> {
  const [rows] = await tenantTx(access, [
    sqlClient`select
        coalesce(sum(case when d.employee_id = ${employeeId} then (v.attributes->>'size_bytes')::bigint end), 0) as employee_bytes,
        coalesce(sum((v.attributes->>'size_bytes')::bigint), 0) as tenant_bytes
      from document_versions v join documents d on d.tenant_id = v.tenant_id and d.id = v.document_id
      where v.tenant_id = ${access.tenantId} and d.record_status <> 'deleted' and v.attributes->>'size_bytes' ~ '^[0-9]+$' and not (v.attributes ? 'purged_at')
        and (v.attributes ? 'content_base64' or v.attributes ? 'object_key')`,
  ]);
  const row = (rows as Row[])[0];
  return { employeeUsedBytes: Number(row?.employee_bytes ?? 0), tenantUsedBytes: Number(row?.tenant_bytes ?? 0) };
}

export async function usageReport(access: Access, employeeId: string): Promise<QuotaReport> {
  return quotaReport(await loadUsage(access, employeeId), storageLimits());
}
