import { describe, expect, it } from "vitest";
import { metricKeyWords, resolveGlassKpi } from "./glass-kpi";

describe("resolveGlassKpi", () => {
  it.each([
    ["active", "people", "core"],
    ["joined", "joiner", "positive"],
    ["notice", "clock", "warning"],
    ["departments", "hierarchy", "structure"],
    ["pendingApprovals", "activity", "core"],
    ["breachedItems", "shield", "warning"],
    ["oldestQueueAgeDays", "clock", "warning"],
    ["dayOneReady", "people", "positive"],
    ["activeHeadcount", "people", "core"],
    ["attritionAnnualisedPercent", "activity", "warning"],
    ["averageCompaRatio", "wallet", "finance"],
    ["orgHealthIndex", "shield", "positive"],
    ["leave_balance", "calendar", "core"],
    ["document-expiry", "document", "core"],
  ])("%s → %s / %s", (key, glyph, tone) => {
    expect(resolveGlassKpi(key)).toEqual({ glyph, tone });
  });

  it("falls back for unknown or empty keys", () => {
    expect(resolveGlassKpi("zzz")).toEqual({ glyph: "fallback", tone: "core" });
    expect(resolveGlassKpi("")).toEqual({ glyph: "fallback", tone: "core" });
  });

  it("matches whole-word prefixes, not substrings", () => {
    expect(resolveGlassKpi("pageViews").glyph).toBe("fallback");
    expect(metricKeyWords("oldestQueueAgeDays")).toEqual(["oldest", "queue", "age", "days"]);
  });

  it.each([
    ["People Core", ["active", "joined", "notice", "departments"]],
    ["HR Operations", ["pendingApprovals", "breachedItems", "oldestQueueAgeDays", "dayOneReady"]],
    ["Command Centre", ["activeHeadcount", "attritionAnnualisedPercent", "averageCompaRatio", "orgHealthIndex"]],
  ])("never repeats a glyph within the %s row", (_row, keys) => {
    const glyphs = keys.map((key) => resolveGlassKpi(key).glyph);
    expect(new Set(glyphs).size).toBe(glyphs.length);
  });
});
