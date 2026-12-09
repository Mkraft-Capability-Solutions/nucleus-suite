import type { S3Config } from "./s3-store";

/** Size and quota limits. Defaults apply when the env var is unset; values are bytes. */
export type StorageLimits = { maxFileBytes: number; employeeQuotaBytes: number; tenantQuotaBytes: number; alertRatio: number };

const MB = 1024 * 1024;

function positive(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function storageLimits(env: Record<string, string | undefined> = process.env): StorageLimits {
  return {
    maxFileBytes: positive(env.STORAGE_MAX_FILE_BYTES, 5 * MB),
    employeeQuotaBytes: positive(env.STORAGE_EMPLOYEE_QUOTA_BYTES, 8 * MB),
    tenantQuotaBytes: positive(env.STORAGE_TENANT_QUOTA_BYTES, 4 * 1024 * MB),
    alertRatio: Math.min(1, positive(env.STORAGE_ALERT_RATIO, 0.8)),
  };
}

/** The bucket config, or null when any variable is unset (local dev then keeps files in Postgres). */
export function s3Config(env: Record<string, string | undefined> = process.env): S3Config | null {
  // STORAGE_S3_* wins; the names Neon's console hands out (AWS_ENDPOINT_URL_S3, AWS_*, S3_BUCKET) are accepted too.
  const endpoint = env.STORAGE_S3_ENDPOINT || env.AWS_ENDPOINT_URL_S3;
  const region = env.STORAGE_S3_REGION || env.AWS_REGION;
  const bucket = env.STORAGE_S3_BUCKET || env.S3_BUCKET;
  const accessKeyId = env.STORAGE_S3_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.STORAGE_S3_SECRET_ACCESS_KEY || env.AWS_SECRET_ACCESS_KEY;
  if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, region, bucket, accessKeyId, secretAccessKey };
}
