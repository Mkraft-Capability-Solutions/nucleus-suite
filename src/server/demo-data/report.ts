import type { DemoScope } from "./options";

export type ReportMode = "seed" | "clean-demo" | "clean-transactional";
export type PerTable = { table: string; created: number; deleted: number; skipped: number; reason?: string };
export type SampleRow = { name: string; department: string; entity: string; currency: string; expat: boolean };
export type CurrencyRow = { currency: string; headcount: number; monthlyPayrollMinor: number; groupCurrencyMinor: number };
export type DemoReport = {
  batchId: string; mode: ReportMode; scope: DemoScope; dryRun: boolean; startedAt: string; finishedAt: string; actor: string;
  tenant: string; perTable: PerTable[]; sample: SampleRow[]; byCurrency: CurrencyRow[]; warnings: string[]; errors: string[];
  /** Total bytes of generated PDF documents (seed only). */
  documentBytes: number;
  /** The tenant's group (reporting) currency used for groupCurrencyMinor. */
  groupCurrency?: string;
};

/** Accumulates per-table deltas across tenants and steps, then renders the report contract. */
export class ReportBuilder {
  private readonly tables = new Map<string, PerTable>();
  readonly warnings: string[] = [];
  readonly errors: string[] = [];
  sample: SampleRow[] = [];
  byCurrency: CurrencyRow[] = [];
  documentBytes = 0;
  groupCurrency: string | undefined;

  constructor(private readonly head: Omit<DemoReport, "perTable" | "sample" | "byCurrency" | "warnings" | "errors" | "finishedAt" | "documentBytes">) {}

  private row(table: string): PerTable {
    let row = this.tables.get(table);
    if (!row) { row = { table, created: 0, deleted: 0, skipped: 0 }; this.tables.set(table, row); }
    return row;
  }
  created(table: string, n: number) { if (n > 0) this.row(table).created += n; }
  deleted(table: string, n: number) { if (n > 0) this.row(table).deleted += n; }
  skipped(table: string, n: number, reason: string) { const row = this.row(table); row.skipped += n; row.reason = reason; }

  /** Applies a before/after count snapshot: growth is "created", shrinkage is "deleted". */
  delta(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>) {
    for (const table of new Set([...before.keys(), ...after.keys()])) {
      const diff = (after.get(table) ?? 0) - (before.get(table) ?? 0);
      if (diff > 0) this.created(table, diff); else if (diff < 0) this.deleted(table, -diff);
    }
  }

  build(finishedAt: Date = new Date()): DemoReport {
    const perTable = [...this.tables.values()].filter((r) => r.created || r.deleted || r.skipped)
      .sort((a, b) => b.created + b.deleted - (a.created + a.deleted) || a.table.localeCompare(b.table));
    return { ...this.head, finishedAt: finishedAt.toISOString(), perTable, sample: this.sample.slice(0, 10),
      byCurrency: [...this.byCurrency].sort((a, b) => a.currency.localeCompare(b.currency)), warnings: [...this.warnings], errors: [...this.errors], documentBytes: this.documentBytes, ...(this.groupCurrency ? { groupCurrency: this.groupCurrency } : {}) };
  }
}
