import "server-only";

import { s3Config } from "./config";
import { S3FileStore } from "./s3-store";
import type { FileStore } from "./types";

export * from "./config";
export * from "./files";
export * from "./keys";
export * from "./quota";
export type * from "./types";

let cached: FileStore | null | undefined;

/** The configured bucket store, or null so callers fall back to the legacy inline layout. */
export function fileStore(): FileStore | null {
  if (cached === undefined) {
    const config = s3Config();
    cached = config ? new S3FileStore(config) : null;
  }
  return cached;
}
