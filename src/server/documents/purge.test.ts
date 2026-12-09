import { describe, expect, it, vi } from "vitest";
import { MemoryFileStore } from "@/server/storage/memory-store";
import { objectKey } from "@/server/storage/keys";
import { purgeDocumentObjects, type PendingObject, type PurgeRepository } from "./purge";


const T = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const D = "33333333-3333-4333-8333-333333333333";
const V1 = "44444444-4444-4444-8444-444444444444";
const V2 = "55555555-5555-4555-8555-555555555555";

function fakeRepo(pending: PendingObject[], expired = 0) {
  const state = { pending: [...pending], settled: [] as Array<{ id: string; deleted: boolean }>, expiredCalls: [] as number[] };
  const repo: PurgeRepository = {
    async markExpired(days) { state.expiredCalls.push(days); return expired; },
    async pendingObjects(limit) { return state.pending.slice(0, limit); },
    async settle(id, outcome) {
      state.settled.push({ id, deleted: outcome.deleted });
      if (outcome.deleted) state.pending = state.pending.filter((p) => p.versionId !== id);
    },
  };
  return { repo, state };
}

describe("purgeDocumentObjects", () => {
  it("deletes the objects of purged versions and clears their markers", async () => {
    const store = new MemoryFileStore();
    const key = objectKey(T, D, V1);
    await store.put(key, new Uint8Array([1]), { contentType: "text/plain", sha256: "x" });
    const { repo, state } = fakeRepo([{ versionId: V1, objectKey: key }]);
    expect(await purgeDocumentObjects(repo, store, T, { retentionDays: 0 })).toEqual({ expired: 0, deleted: 1, failed: 0 });
    expect(store.objects.has(key)).toBe(false);
    expect(state.expiredCalls).toEqual([]);
    expect(state.settled).toEqual([{ id: V1, deleted: true }]);
  });

  it("marks expired versions only when a retention window is configured", async () => {
    const { repo, state } = fakeRepo([], 3);
    expect((await purgeDocumentObjects(repo, new MemoryFileStore(), T, { retentionDays: 30 })).expired).toBe(3);
    expect(state.expiredCalls).toEqual([30]);
  });

  it("keeps a failed delete pending for the next run and retries it", async () => {
    const store = new MemoryFileStore();
    const key = objectKey(T, D, V1);
    await store.put(key, new Uint8Array([1]), { contentType: "text/plain", sha256: "x" });
    const spy = vi.spyOn(store, "delete").mockRejectedValueOnce(new Error("bucket unavailable"));
    const { repo, state } = fakeRepo([{ versionId: V1, objectKey: key }]);
    expect(await purgeDocumentObjects(repo, store, T, { retentionDays: 0 })).toMatchObject({ deleted: 0, failed: 1 });
    expect(state.pending).toHaveLength(1);
    expect(await purgeDocumentObjects(repo, store, T, { retentionDays: 0 })).toMatchObject({ deleted: 1, failed: 0 });
    expect(state.pending).toHaveLength(0);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("never deletes another tenant's object and is idempotent for absent objects", async () => {
    const store = new MemoryFileStore();
    const foreign = objectKey(OTHER, D, V1);
    await store.put(foreign, new Uint8Array([1]), { contentType: "text/plain", sha256: "x" });
    const { repo } = fakeRepo([{ versionId: V1, objectKey: foreign }, { versionId: V2, objectKey: objectKey(T, D, V2) }]);
    const result = await purgeDocumentObjects(repo, store, T, { retentionDays: 0 });
    expect(result.failed).toBe(0);
    expect(store.objects.has(foreign)).toBe(true);
  });

  it("handles at most one bounded batch per run", async () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ versionId: `v${i}`, objectKey: objectKey(T, D, V1) }));
    const { repo } = fakeRepo(items);
    expect((await purgeDocumentObjects(repo, new MemoryFileStore(), T, { retentionDays: 0, batchSize: 2 })).deleted).toBe(2);
  });

  it("does nothing against the legacy database layout (no bucket)", async () => {
    const { repo } = fakeRepo([{ versionId: V1, objectKey: objectKey(T, D, V1) }]);
    expect(await purgeDocumentObjects(repo, null, T, { retentionDays: 0 })).toEqual({ expired: 0, deleted: 0, failed: 0 });
  });
});
