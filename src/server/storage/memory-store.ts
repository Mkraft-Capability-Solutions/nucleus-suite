import type { FileHead, FileStore } from "./types";

/** In-memory store for tests and tools; never selected by configuration. */
export class MemoryFileStore implements FileStore {
  readonly backend = "bucket" as const;
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string; sha256: string }>();
  failNextPut = false;

  async put(key: string, bytes: Uint8Array, meta: { contentType: string; sha256: string }): Promise<void> {
    if (this.failNextPut) { this.failNextPut = false; throw new Error("put failed"); }
    this.objects.set(key, { bytes: new Uint8Array(bytes), ...meta });
  }

  async get(key: string): Promise<ReadableStream<Uint8Array> | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    return new Response(found.bytes as BodyInit).body;
  }

  async head(key: string): Promise<FileHead | null> {
    const found = this.objects.get(key);
    return found ? { size: found.bytes.length, sha256: found.sha256, contentType: found.contentType } : null;
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}
