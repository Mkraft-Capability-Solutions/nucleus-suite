/**
 * Semantic resolver for the glass KPI icon: maps a card's stable metric key (never its translated label) to a glyph
 * and a tone. Keys are split into words (camelCase, snake_case, kebab-case) and a rule term matches a word it prefixes.
 */
export const GLASS_KPI_GLYPHS = ["people", "joiner", "calendar", "wallet", "document", "shield", "hierarchy", "activity", "clock", "fallback"] as const;
export const GLASS_KPI_TONES = ["core", "positive", "warning", "structure", "finance"] as const;

export type GlassKpiGlyph = (typeof GLASS_KPI_GLYPHS)[number];
export type GlassKpiTone = (typeof GLASS_KPI_TONES)[number];
export interface GlassKpiSemantic { glyph: GlassKpiGlyph; tone: GlassKpiTone }

type Rule<T> = readonly [T, readonly string[]];

/** First match wins, so the more specific subjects come first. */
const GLYPH_RULES: readonly Rule<GlassKpiGlyph>[] = [
  ["shield", ["health", "breach", "complian", "statut", "risk", "policy", "security", "violation"]],
  ["wallet", ["compa", "salary", "pay", "ctc", "cost", "wage", "budget", "finance", "currency", "amount"]],
  ["clock", ["oldest", "age", "notice", "sla", "wait", "hour", "late", "overtime"]],
  ["activity", ["index", "score", "engagement", "attrition", "trend", "pending", "queue", "inbox"]],
  ["hierarchy", ["department", "org", "structure", "entity", "location", "band", "grade", "position"]],
  ["document", ["document", "completeness", "record", "letter", "form", "file"]],
  ["calendar", ["leave", "holiday", "calendar", "week", "month", "roster", "shift"]],
  ["joiner", ["joine", "joining", "hire", "onboard", "newcomer"]],
  ["people", ["headcount", "employee", "active", "present", "absent", "joine", "joining", "ready", "exit", "staff", "people", "hire"]],
];

const TONE_RULES: readonly Rule<GlassKpiTone>[] = [
  ["warning", ["breach", "attrition", "exit", "notice", "absent", "overdue", "oldest", "risk", "violation", "late"]],
  ["finance", ["compa", "salary", "pay", "ctc", "cost", "wage", "budget", "finance", "currency", "amount"]],
  ["positive", ["present", "ready", "joine", "joining", "hire", "complete", "health", "engagement"]],
  ["structure", ["department", "org", "structure", "entity", "band", "grade", "position", "ai", "agent"]],
];

const FALLBACK: GlassKpiSemantic = { glyph: "fallback", tone: "core" };

/** Lower-case words of a metric key: `oldestQueueAgeDays` → oldest, queue, age, days. */
export function metricKeyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function match<T>(words: readonly string[], rules: readonly Rule<T>[]): T | null {
  for (const [result, terms] of rules) if (words.some((w) => terms.some((term) => w.startsWith(term)))) return result;
  return null;
}

/** Glyph and tone for a metric key; an unknown key gets the neutral fallback glyph in the core tone. */
export function resolveGlassKpi(key: string): GlassKpiSemantic {
  const words = metricKeyWords(key);
  if (words.length === 0) return FALLBACK;
  return { glyph: match(words, GLYPH_RULES) ?? FALLBACK.glyph, tone: match(words, TONE_RULES) ?? FALLBACK.tone };
}
