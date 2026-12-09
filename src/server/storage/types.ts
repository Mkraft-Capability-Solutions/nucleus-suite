/** Where a stored file's bytes live. `database` is the legacy base64-in-Postgres layout. */
export type StorageBackend = "bucket" | "database";

export type FileHead = { size: number; sha256: string | null; contentType: string | null };

/**
 * Object storage port. Keys come from `objectKey` only (tenant-prefixed, no PII, no file names);
 * implementations never interpret them beyond addressing.
 */
export interface FileStore {
  readonly backend: StorageBackend;
  put(key: string, bytes: Uint8Array, meta: { contentType: string; sha256: string }): Promise<void>;
  get(key: string): Promise<ReadableStream<Uint8Array> | null>;
  head(key: string): Promise<FileHead | null>;
  delete(key: string): Promise<void>;
}
