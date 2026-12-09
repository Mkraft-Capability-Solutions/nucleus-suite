import { HttpError, type ErrorDetail } from "@/server/platform/http";
import { messageKeyFor } from "@/server/platform/error-catalog";
import type { StorageLimits } from "./config";

export type QuotaUsage = { employeeUsedBytes: number; tenantUsedBytes: number };

export type QuotaReport = {
  employee: { usedBytes: number; limitBytes: number };
  tenant: { usedBytes: number; limitBytes: number; alert: boolean };
};

/** Real numbers for the Documents UI: used / limit, with the 80 % alert flag. */
export function quotaReport(usage: QuotaUsage, limits: StorageLimits): QuotaReport {
  return {
    employee: { usedBytes: usage.employeeUsedBytes, limitBytes: limits.employeeQuotaBytes },
    tenant: { usedBytes: usage.tenantUsedBytes, limitBytes: limits.tenantQuotaBytes, alert: usage.tenantUsedBytes >= limits.tenantQuotaBytes * limits.alertRatio },
  };
}

function detail(code: string, issue: string, used: number, limit: number): ErrorDetail {
  return { field: "file", issue, messageKey: messageKeyFor(code, issue), used, limit };
}

/** Throws a Problem Details error (issue codes map to localized messages) when the file would exceed a limit. */
export function assertWithinQuota(fileBytes: number, usage: QuotaUsage, limits: StorageLimits): void {
  if (fileBytes > limits.maxFileBytes) {
    throw new HttpError({ status: 413, code: "PAYLOAD_TOO_LARGE", message: "The file is larger than the allowed size.", details: [detail("PAYLOAD_TOO_LARGE", "file_too_large", fileBytes, limits.maxFileBytes)] });
  }
  if (usage.employeeUsedBytes + fileBytes > limits.employeeQuotaBytes) {
    throw new HttpError({ status: 413, code: "QUOTA_EXCEEDED", message: "This employee's document storage is full.", details: [detail("QUOTA_EXCEEDED", "employee_quota", usage.employeeUsedBytes, limits.employeeQuotaBytes)] });
  }
  if (usage.tenantUsedBytes + fileBytes > limits.tenantQuotaBytes) {
    throw new HttpError({ status: 413, code: "QUOTA_EXCEEDED", message: "The organisation's document storage is full.", details: [detail("QUOTA_EXCEEDED", "tenant_quota", usage.tenantUsedBytes, limits.tenantQuotaBytes)] });
  }
}
