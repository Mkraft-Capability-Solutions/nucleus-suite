/** Data model for the small infographic inside a KPI card. Every shape is derived only from values the card already has. */

export type KpiGlyph = "person" | "desk" | "dot";

export type KpiSegment = { key: string | null; count: number; fraction: number };

export type KpiFigure =
  | { kind: "ring"; fraction: number; /** Share beyond the whole (e.g. 0.17 for 117%), capped at one extra whole. */ over?: number }
  | { kind: "icons"; glyph: KpiGlyph; filled: number; total: number; overflow: boolean }
  | { kind: "split"; segments: KpiSegment[]; total: number }
  | { kind: "none" };

/** Most icons drawn in a run; larger values draw a full run and mark the overflow. */
export const KPI_ICON_CAP = 10;
/** Most named segments in a split bar; the rest fold into one "other" segment (key null). */
export const KPI_SPLIT_CAP = 3;
/** Units whose value is already a share of a fixed whole (percent, score out of 100). */
const PERCENT_UNITS = new Set(["%", "/100"]);

const clamp01 = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

export function kpiFigureFor({ value, unit, of, glyph = "dot" }: {
  value: number | null | undefined; unit?: string; of?: number | null; glyph?: KpiGlyph;
}): KpiFigure {
  if (value === null || value === undefined || !Number.isFinite(value)) return { kind: "none" };
  if (unit && PERCENT_UNITS.has(unit.trim())) {
    const over = clamp01(value / 100 - 1);
    return over > 0 ? { kind: "ring", fraction: 1, over } : { kind: "ring", fraction: clamp01(value / 100) };
  }
  if (typeof of === "number" && of > 0) {
    // A part of a known whole: KPI_ICON_CAP icons, filled in proportion (a non-zero part always fills one).
    return { kind: "icons", glyph, filled: value > 0 ? Math.max(1, Math.round(clamp01(value / of) * KPI_ICON_CAP)) : 0, total: KPI_ICON_CAP, overflow: false };
  }
  if (unit) return { kind: "none" };
  // A plain count: one icon per unit, up to the cap.
  const count = Math.max(0, Math.round(value));
  return { kind: "icons", glyph, filled: Math.min(count, KPI_ICON_CAP), total: Math.min(Math.max(count, 1), KPI_ICON_CAP), overflow: count > KPI_ICON_CAP };
}

/** Split a set of counts into the largest segments plus one folded remainder, fractions summing to 1. */
export function kpiSplit(counts: Iterable<[string, number]>, cap = KPI_SPLIT_CAP): KpiFigure {
  const entries = [...counts].filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return { kind: "none" };
  // A split of one category carries no information: show the count as an icon run instead.
  if (entries.length < 2) return kpiFigureFor({ value: total, glyph: "person" });
  const head = entries.length > cap + 1 ? entries.slice(0, cap) : entries;
  const rest = entries.slice(head.length).reduce((sum, [, count]) => sum + count, 0);
  const segments: KpiSegment[] = head.map(([key, count]) => ({ key, count, fraction: count / total }));
  if (rest > 0) segments.push({ key: null, count: rest, fraction: rest / total });
  return { kind: "split", segments, total };
}
