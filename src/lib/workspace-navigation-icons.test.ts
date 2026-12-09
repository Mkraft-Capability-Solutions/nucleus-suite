import { describe, expect, it } from "vitest";
import catalog from "@/config/ui/navigation.catalog.json";
import { resolveNavigationIconName } from "./workspace-navigation";

type Entry = { where: string; icon: string };

/** Every icon in the menu: the module (domain) icons and every screen (item) icon. */
const entries: Entry[] = catalog.domains.flatMap((domain) => [
  { where: `domain ${domain.id}`, icon: domain.icon },
  ...domain.groups.flatMap((group) => group.items.map((item) => ({ where: `item ${item.id}`, icon: item.icon }))),
]);

describe("navigation catalog icons", () => {
  it("resolves every icon name to a known glyph (no silent fallback)", () => {
    const unknown = entries.filter((entry) => resolveNavigationIconName(entry.icon) === null);
    expect(unknown).toEqual([]);
  });

  it("never shows the same glyph twice in the menu", () => {
    const byGlyph = new Map<string, string[]>();
    for (const entry of entries) {
      const glyph = resolveNavigationIconName(entry.icon) ?? entry.icon;
      byGlyph.set(glyph, [...(byGlyph.get(glyph) ?? []), entry.where]);
    }
    const repeated = [...byGlyph].filter(([, where]) => where.length > 1).map(([glyph, where]) => `${glyph}: ${where.join(", ")}`);
    expect(repeated).toEqual([]);
  });

  it("does not reuse the left rail's catalog-toggle glyph", () => {
    const usesLayers = entries.filter((entry) => resolveNavigationIconName(entry.icon) === "LayersOutlined");
    expect(usesLayers).toEqual([]);
  });

  it("resolves every operational screen icon", () => {
    const unknown = Object.entries(catalog.operationalIcons).filter(([, icon]) => resolveNavigationIconName(icon) === null);
    expect(unknown).toEqual([]);
  });
});
