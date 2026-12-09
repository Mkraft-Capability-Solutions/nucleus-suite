/** Pure classification of Drizzle ledger rows against the journal. Shared by db:doctor, db:reconcile, db:migrate and platform:setup. */

export type JournalFile = { idx: number; when: number; tag: string; hash: string };
export type AppliedRow = { id?: number; hash: string; created_at: string | number };

export type AppliedClass =
  | { kind: "journal"; row: AppliedRow; tag: string }
  | { kind: "journal-other-timestamp"; row: AppliedRow; tag: string }
  | { kind: "legacy-ledgered"; row: AppliedRow; tag?: string }
  | { kind: "legacy-unmatched"; row: AppliedRow }
  | { kind: "hash-changed"; row: AppliedRow; tag: string };

export type JournalStatus = "applied" | "applied-under-different-timestamp" | "pending-hash-changed" | "pending";
export type JournalClass = { entry: JournalFile; status: JournalStatus };

/** Mirrors verifyAppliedMigrationHashes: a row is accepted only if its created_at is a journal `when` with the same hash, or its hash is ledger-listed. */
export function classifyApplied(rows: readonly AppliedRow[], files: readonly JournalFile[], ledgerHashes: ReadonlySet<string> = new Set()): AppliedClass[] {
  const byWhen = new Map(files.map((f) => [f.when, f]));
  const byHash = new Map(files.map((f) => [f.hash, f]));
  return rows.map((row): AppliedClass => {
    const at = byWhen.get(Number(row.created_at));
    if (at && at.hash === row.hash) return { kind: "journal", row, tag: at.tag };
    if (ledgerHashes.has(row.hash)) {
      return { kind: "legacy-ledgered", row, tag: byHash.get(row.hash)?.tag };
    }
    if (at) return { kind: "hash-changed", row, tag: at.tag };
    const known = byHash.get(row.hash);
    return known ? { kind: "journal-other-timestamp", row, tag: known.tag } : { kind: "legacy-unmatched", row };
  });
}

/** Rows the verifier rejects unless they are recorded in the legacy ledger. */
export function offendingRows(classes: readonly AppliedClass[]): AppliedClass[] {
  return classes.filter((c) => c.kind !== "journal" && c.kind !== "legacy-ledgered");
}

export function classifyJournal(files: readonly JournalFile[], rows: readonly AppliedRow[]): JournalClass[] {
  const hashes = new Set(rows.map((r) => r.hash));
  const whens = new Map(rows.map((r) => [Number(r.created_at), r.hash]));
  return files.map((entry): JournalClass => {
    if (whens.get(entry.when) === entry.hash) return { entry, status: "applied" };
    if (hashes.has(entry.hash)) return { entry, status: "applied-under-different-timestamp" };
    if (whens.has(entry.when)) return { entry, status: "pending-hash-changed" };
    return { entry, status: "pending" };
  });
}

/** Migrations that truly still need to run: no ledger row carries their hash. */
export function trulyPending(files: readonly JournalFile[], rows: readonly AppliedRow[]): JournalFile[] {
  return classifyJournal(files, rows).filter((c) => c.status === "pending" || c.status === "pending-hash-changed").map((c) => c.entry);
}

/** Rows to record in the legacy ledger: everything the verifier would reject. */
export function legacyCandidates(classes: readonly AppliedClass[]): AppliedRow[] {
  return classes.filter((c) => c.kind === "journal-other-timestamp" || c.kind === "legacy-unmatched").map((c) => c.row);
}
