import { describe, expect, it } from "vitest";
import { capabilityGroupsFor, ungroupedTools } from "@/lib/ai/capabilities";
import { describeCapabilities, greetingText, outOfScopeText } from "@/lib/ai/assistant-i18n";
import { NUCLEUS_ACTIONS } from "@/lib/ai/nucleus-catalog";
import { OUT_OF_SCOPE_TEXT, declarationsFor } from "@/lib/ai/nucleus-tools";
import en from "@/locales/en/assistant.json";
import { locales } from "@/locales";

const ALL_TOOLS = declarationsFor().map((d) => d.name);

describe("capability answer", () => {
  it("covers every registered tool (a new tool without a capability group fails here)", () => {
    expect(ungroupedTools(ALL_TOOLS)).toEqual([]);
    expect(ungroupedTools(NUCLEUS_ACTIONS.map((a) => a.name))).toEqual([]);
  });

  it("is generated from the tools registered for the caller, not a fixed sentence", () => {
    const readsOnly = declarationsFor([]).map((d) => d.name);
    expect(capabilityGroupsFor(readsOnly)).not.toContain("action_apply_leave");
    expect(capabilityGroupsFor(ALL_TOOLS)).toContain("action_raise_travel_request");
    expect(describeCapabilities("en", readsOnly)).not.toContain(en.volt_cap_action_apply_leave);
    expect(describeCapabilities("en", ALL_TOOLS)).toContain(en.volt_cap_mobility);
  });

  it("is localized in the interface language", () => {
    const hindi = describeCapabilities("hi-IN", ["visa_list"]);
    expect(hindi).toContain(locales.hi.assistant.volt_capabilities_intro);
    expect(hindi).toContain(locales.hi.assistant.volt_cap_mobility);
  });
});

describe("greeting and refusal copy", () => {
  it("greets by name, or neutrally, from the locale files", () => {
    expect(greetingText("en", "Asha")).toBe("Hi Asha, what can I do for you?");
    expect(greetingText("en", null)).toBe("Hi, what can I do for you?");
    expect(greetingText("hi", "Asha")).toContain("Asha");
    expect(greetingText("hi", "Asha")).not.toBe(greetingText("en", "Asha"));
  });
  it("never starts the greeting with the refusal", () => {
    expect(greetingText("en", "Asha").startsWith("I am the Nucleus Suite Assistant")).toBe(false);
  });
  it("keeps the owner's refusal text in English and localizes it elsewhere", () => {
    expect(outOfScopeText("en")).toBe(OUT_OF_SCOPE_TEXT);
    expect(outOfScopeText("fr")).not.toBe(OUT_OF_SCOPE_TEXT);
  });
  it("defines every assistant key in all 11 locales", () => {
    const keys = Object.keys(en).filter((key) => key.startsWith("volt_"));
    for (const [lang, catalog] of Object.entries(locales)) {
      const assistant = (catalog as { assistant: Record<string, unknown> }).assistant;
      for (const key of keys) expect(typeof assistant[key], `${lang}.${key}`).toBe("string");
    }
  });
});
