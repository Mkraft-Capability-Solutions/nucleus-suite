import { describe, expect, it } from "vitest";
import { classifyApplied, classifyJournal, legacyCandidates, offendingRows, trulyPending, type JournalFile } from "./migration-state";

const files: JournalFile[] = [
  { idx: 0, when: 100, tag: "0000_a", hash: "ha" },
  { idx: 1, when: 200, tag: "0001_b", hash: "hb" },
  { idx: 2, when: 300, tag: "0002_c", hash: "hc" },
];

describe("migration-state", () => {
  const rows = [{ hash: "ha", created_at: "100" }, { hash: "hb", created_at: 150 }, { hash: "gone", created_at: 160 }];

  it("classifies applied rows", () => {
    const kinds = classifyApplied(rows, files).map((c) => c.kind);
    expect(kinds).toEqual(["journal", "journal-other-timestamp", "legacy-unmatched"]);
  });

  it("flags edited SQL as hash-changed and never ledgerable", () => {
    const c = classifyApplied([{ hash: "x", created_at: 200 }], files);
    expect(c[0].kind).toBe("hash-changed");
    expect(legacyCandidates(c)).toHaveLength(0);
    expect(offendingRows(c)).toHaveLength(1);
  });

  it("accepts ledger-listed hashes", () => {
    const c = classifyApplied(rows, files, new Set(["hb", "gone"]));
    expect(offendingRows(c)).toHaveLength(0);
  });

  it("detects truly pending by hash, not timestamp", () => {
    expect(classifyJournal(files, rows).map((j) => j.status)).toEqual(["applied", "applied-under-different-timestamp", "pending"]);
    expect(trulyPending(files, rows).map((f) => f.tag)).toEqual(["0002_c"]);
  });

  it("lists rows to record", () => {
    expect(legacyCandidates(classifyApplied(rows, files)).map((r) => r.hash)).toEqual(["hb", "gone"]);
  });
});
