import { locales, defaultLocale, type SupportedLocale } from "@/locales";
import { formatMessage, type MessageParams } from "@/lib/icu-format";
import { baseLanguage } from "@/lib/ai/assistant-intents";
import { capabilityGroupsFor } from "@/lib/ai/capabilities";

/**
 * Assistant copy resolved outside React (server prompts, pre-model replies). Every string comes from
 * `src/locales/<lang>/assistant.json`; English is the fallback per key. Imported by server code only, so the
 * locale catalogs never enter a client bundle through this module.
 */

type Catalog = Record<string, unknown>;

function catalogFor(language: string): Catalog {
  const lang = (language in locales ? language : defaultLocale) as SupportedLocale;
  return ((locales[lang] as { assistant?: Catalog }).assistant ?? {}) as Catalog;
}

/** One assistant message in the given interface language, ICU-formatted. Falls back to English, then to the key. */
export function assistantText(locale: string | null | undefined, key: string, params: MessageParams = {}): string {
  const language = baseLanguage(locale);
  const own = catalogFor(language)[key];
  const english = catalogFor(defaultLocale)[key];
  const template = typeof own === "string" ? own : typeof english === "string" ? english : key;
  return formatMessage(template, params, language);
}

/** "Hi Asha, what can I do for you?" — or the neutral greeting when no name is known. */
export function greetingText(locale: string | null | undefined, name: string | null): string {
  return name ? assistantText(locale, "volt_greeting_named", { name }) : assistantText(locale, "volt_greeting_neutral");
}

/** The capability answer, generated from the tools registered for this caller, in the interface language. */
export function describeCapabilities(locale: string | null | undefined, toolNames: readonly string[]): string {
  const lines = capabilityGroupsFor(toolNames).map((group) => `- ${assistantText(locale, `volt_cap_${group}`)}`);
  return [assistantText(locale, "volt_capabilities_intro"), ...lines].join("\n");
}

/** The owner's refusal text for off-topic requests, in the interface language. */
export function outOfScopeText(locale: string | null | undefined): string {
  return assistantText(locale, "volt_out_of_scope");
}
