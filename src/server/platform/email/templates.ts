import "server-only";

import { getMessagesForLocale, translate, type TranslationParams } from "@/lib/i18n";

/**
 * Email templates. Subject and body text resolve from locale keys in `src/locales/<lang>/interface.json` under the
 * flat `email` namespace (`<templateKey>Subject`, `<templateKey>Body`, shared `footer`) (ICU MessageFormat). The HTML part is the rendered text with every character HTML-escaped, so
 * interpolated values can never inject markup. When a locale key is not present yet, each template falls back to a
 * named parameter that already carries user-facing, localized content (never to literal copy in code).
 */

export const EMAIL_TEMPLATES = {
  /** A copy of an in-app notification: params `title`, `body`, optional `recipientName`. */
  notification: { subjectFallbackParam: "title", bodyFallbackParam: "body" },
} as const satisfies Record<string, { subjectFallbackParam: string; bodyFallbackParam: string }>;

export type EmailTemplateKey = keyof typeof EMAIL_TEMPLATES;
export type EmailParams = TranslationParams;

/** Locale keys for a template (and the shared footer). */
export function emailKeys(templateKey: EmailTemplateKey) {
  return {
    subject: `email.${templateKey}Subject`,
    body: `email.${templateKey}Body`,
    footer: "email.footer",
  } as const;
}

/** Resolves a key to a formatted message, or undefined when the key does not exist for the locale. */
export type EmailTranslator = (locale: string, key: string, params: EmailParams) => string | undefined;

export const defaultTranslator: EmailTranslator = (locale, key, params) => {
  const value = translate(getMessagesForLocale(locale), key, params);
  // translate() echoes the key itself when nothing matches.
  return value && value !== key ? value : undefined;
};

const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] ?? character);
}

/** Subjects are single-line header values: collapse CR/LF and surrounding whitespace. */
function toHeaderLine(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\s{2,}/g, " ").trim();
}

function textToHtml(lang: string, text: string): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("\n");
  return `<!DOCTYPE html>\n<html lang="${escapeHtml(lang)}"><head><meta charset="utf-8"></head><body>\n${paragraphs}\n</body></html>`;
}

export type RenderedEmail = { subject: string; text: string; html: string };

export function renderEmail(
  templateKey: EmailTemplateKey,
  params: EmailParams,
  locale: string,
  translator: EmailTranslator = defaultTranslator,
): RenderedEmail {
  const template = EMAIL_TEMPLATES[templateKey];
  const keys = emailKeys(templateKey);
  const fallback = (name: string) => {
    const value = params[name];
    return value === undefined ? "" : String(value);
  };
  const subject = toHeaderLine(translator(locale, keys.subject, params) ?? fallback(template.subjectFallbackParam));
  const body = translator(locale, keys.body, params) ?? fallback(template.bodyFallbackParam);
  const footer = translator(locale, keys.footer, params);
  const text = footer ? `${body}\n\n${footer}` : body;
  return { subject, text, html: textToHtml(locale, text) };
}
