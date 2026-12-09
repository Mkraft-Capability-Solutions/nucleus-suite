import { objectKey } from "./keys";
import { createHash } from "node:crypto";
const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
import type { FileStore } from "./types";

export type LegacyFile = { tenantId: string; documentId: string; versionId: string; contentBase64: string; mime: string; sha256: string | null };

export type MigrationPorts = {
  /** Versions of one tenant that still hold `content_base64`, ordered by version id, after the cursor. */
  candidates(tenantId: string, afterVersionId: string | null, limit: number): Promise<LegacyFile[]>;
  /** Records the object key and removes `content_base64`. Only called after the bucket copy is verified. */
  markMigrated(file: LegacyFile, update: { objectKey: string; sha256: string; sizeBytes: number }): Promise<void>;
};

export type MigrationCounts = { scanned: number; copied: number; verified: number; cleared: number; failed: number };

/**
 * Moves one tenant's legacy base64 files to the bucket. Dry-run (apply=false) only counts. Resumable:
 * migrated rows no longer match `candidates`, and a re-copy of the same key is harmless. Counts only; no content is logged.
 */
export async function migrateTenant(opts: {
  store: FileStore; ports: MigrationPorts; tenantId: string; apply: boolean; batchSize?: number; delayMs?: number; sleep?: (ms: number) => Promise<void>;
}): Promise<MigrationCounts> {
  const counts: MigrationCounts = { scanned: 0, copied: 0, verified: 0, cleared: 0, failed: 0 };
  const batchSize = opts.batchSize ?? 25;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let cursor: string | null = null;
  for (;;) {
    const batch = await opts.ports.candidates(opts.tenantId, cursor, batchSize);
    if (!batch.length) return counts;
    for (const file of batch) {
      counts.scanned += 1;
      cursor = file.versionId;
      if (!opts.apply) continue;
      try {
        const bytes = new Uint8Array(Buffer.from(file.contentBase64, "base64"));
        const sha256 = sha256Of(bytes);
        if (file.sha256 && file.sha256 !== sha256) throw new Error("recorded checksum differs from the stored bytes");
        const key = objectKey(file.tenantId, file.documentId, file.versionId);
        await opts.store.put(key, bytes, { contentType: file.mime, sha256 });
        counts.copied += 1;
        const head = await opts.store.head(key);
        const stream = await opts.store.get(key);
        const echoed = stream ? new Uint8Array(await new Response(stream).arrayBuffer()) : null;
        if (!head || head.size !== bytes.length || !echoed || sha256Of(echoed) !== sha256) throw new Error("verification failed");
        counts.verified += 1;
        await opts.ports.markMigrated(file, { objectKey: key, sha256, sizeBytes: bytes.length });
        counts.cleared += 1;
      } catch {
        counts.failed += 1;
      }
      if (opts.delayMs) await sleep(opts.delayMs);
    }
  }
}
