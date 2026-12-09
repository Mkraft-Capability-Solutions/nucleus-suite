import { createHash } from "node:crypto";
import { HttpError } from "@/server/platform/http";
import { keyBelongsToTenant, objectKey } from "./keys";
import type { FileStore } from "./types";

/** What a version row records about where its bytes are. Spread into `document_versions.attributes`. */
export type StoredFileAttributes = { storage_backend: "bucket" | "database"; object_key?: string; sha256: string; size_bytes: number; content_base64?: string };

export const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Writes the bytes: to the bucket when one is configured, otherwise inline (legacy layout, local dev).
 * Call BEFORE the database transaction; on a failed transaction call `discardFile` to drop the orphan.
 */
export async function putVersionFile(store: FileStore | null, ids: { tenantId: string; documentId: string; versionId: string }, bytes: Uint8Array, contentType: string): Promise<StoredFileAttributes> {
  const sha256 = sha256Of(bytes);
  if (!store) return { storage_backend: "database", sha256, size_bytes: bytes.length, content_base64: Buffer.from(bytes).toString("base64") };
  const key = objectKey(ids.tenantId, ids.documentId, ids.versionId);
  await store.put(key, bytes, { contentType, sha256 });
  return { storage_backend: "bucket", object_key: key, sha256, size_bytes: bytes.length };
}

/** Best-effort removal of an object written for a transaction that did not commit. */
export async function discardFile(store: FileStore | null, tenantId: string, stored: StoredFileAttributes): Promise<void> {
  if (!store || !stored.object_key || !keyBelongsToTenant(stored.object_key, tenantId)) return;
  try { await store.delete(stored.object_key); } catch (error) {
    console.warn("[storage] orphan cleanup deferred", { reason: (error as Error).name });
  }
}

export type VersionFileRef = { object_key?: string | null; content_base64?: string | null };

/** Bucket first, then the legacy inline copy, so files written before the move keep working. */
export async function readVersionFile(store: FileStore | null, tenantId: string, ref: VersionFileRef): Promise<Uint8Array | null> {
  if (ref.object_key) {
    if (!keyBelongsToTenant(ref.object_key, tenantId)) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This file is not available." });
    if (store) {
      const stream = await store.get(ref.object_key);
      if (stream) return new Uint8Array(await new Response(stream).arrayBuffer());
    }
  }
  if (ref.content_base64) return new Uint8Array(Buffer.from(ref.content_base64, "base64"));
  return null;
}

/** Removes the object behind a purged or deleted version; legacy inline copies are cleared by the SQL update. */
export async function deleteVersionFile(store: FileStore | null, tenantId: string, ref: VersionFileRef): Promise<void> {
  if (!store || !ref.object_key) return;
  if (!keyBelongsToTenant(ref.object_key, tenantId)) return;
  await store.delete(ref.object_key);
}
