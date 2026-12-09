import { describe, expect, it } from "vitest";
import { getMessagesForLocale, translate } from "@/lib/i18n";

describe("translate nested keys", () => {
  it("resolves_keys_deeper_than_namespace_dot_key", () => {
    const en = getMessagesForLocale("en");
    expect(translate(en, "navigation.menu.home.label", "home")).toBe("Home");
    expect(translate(en, "navigation.menu.home.categories.area_dashboards", "area_dashboards")).toBe("Area dashboards");
  });

  it("resolves_nested_keys_in_other_locales", () => {
    const hi = getMessagesForLocale("hi");
    const label = translate(hi, "navigation.menu.home.label", "home");
    expect(label).not.toBe("home");
    expect(label).not.toBe("Home");
  });

  it("still_falls_back_when_the_key_is_missing", () => {
    expect(translate(getMessagesForLocale("en"), "navigation.menu.nope.label", "fallback")).toBe("fallback");
  });
});
