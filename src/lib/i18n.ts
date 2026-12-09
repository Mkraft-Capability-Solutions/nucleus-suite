import publicContent from '@/config/public-site.json';
import englishInterface from '@/locales/en/interface.json';
import { locales, defaultLocale, type SupportedLocale } from '@/locales';
import { publicTranslations } from '@/locales/translations';
import { formatMessage } from '@/lib/icu-format';

export type Messages = Record<string, any>;
export type TranslationParams = Record<string, string | number>;

function publicMessages(value: unknown, path = '', output: Record<string, string> = {}): Record<string, string> {
  if (typeof value === 'string') {
    const field = path.split('.').at(-1);
    if (!['id', 'href', 'icon'].includes(field || '')) output[path] = value;
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) publicMessages(child, path ? `${path}.${key}` : key, output);
  }
  return output;
}

export function buildLocaleMessages(localeKey: SupportedLocale): Messages {
  const slice = locales[localeKey] || locales[defaultLocale];
  const publicLangDict = publicTranslations[localeKey] || {};
  const currentPublic = (slice as any)?.publicContent || publicContent;
  const basePublicMessages = publicMessages(currentPublic);

  return {
    ...englishInterface,
    ...slice,
    meta: {
      locale: localeKey,
    },
    publicContent: currentPublic,
    publicStrings: {
      ...basePublicMessages,
      ...publicLangDict,
    },
  };
}

export const defaultMessages: Messages = buildLocaleMessages(defaultLocale);

export function getMessagesForLocale(localeKey: string): Messages {
  const normalized = (localeKey || defaultLocale).toLowerCase() as SupportedLocale;
  if (normalized in locales) {
    return buildLocaleMessages(normalized);
  }
  return defaultMessages;
}

// Cache for reverse English string lookups to find namespace & key
// Every (namespace, key) whose English text matches, so a lookup can prefer one the target locale translates.
let englishReverseMap: Map<string, Array<{ namespace: string; key: string }>> | null = null;

function getEnglishReverseMap(): Map<string, Array<{ namespace: string; key: string }>> {
  if (englishReverseMap) return englishReverseMap;
  const map = new Map<string, Array<{ namespace: string; key: string }>>();
  for (const [namespace, dict] of Object.entries(defaultMessages)) {
    if (dict && typeof dict === 'object' && namespace !== 'meta') {
      for (const [key, value] of Object.entries(dict)) {
        if (typeof value === 'string') {
          const text = value.toLowerCase().trim();
          const list = map.get(text);
          if (list) list.push({ namespace, key });
          else map.set(text, [{ namespace, key }]);
        }
      }
    }
  }
  englishReverseMap = map;
  return map;
}

/** A string at a dotted path through nested message objects (`a.b.c.d`), or undefined. */
function readNestedMessage(messages: Messages, path: string): string | undefined {
  let node: unknown = messages;
  for (const part of path.split('.')) {
    if (!node || typeof node !== 'object' || !Object.hasOwn(node, part)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

export function translate(
  messages: Messages,
  namespaceOrKey: string,
  keyOrParams?: string | TranslationParams,
  paramsOrFallback?: string | TranslationParams,
): string {
  if (!namespaceOrKey) return '';
  let namespace = namespaceOrKey;
  let key: string | undefined;
  let fallback: string | undefined;
  let actualParams: TranslationParams = {};

  const dottedNamespace = messages[namespaceOrKey] ?? defaultMessages[namespaceOrKey];
  if (
    namespaceOrKey.includes('.') &&
    typeof keyOrParams === 'string' &&
    dottedNamespace &&
    typeof dottedNamespace === 'object' &&
    Object.hasOwn(dottedNamespace, keyOrParams)
  ) {
    // Dotted namespace + key call (interface.json resources):
    // e.g. t('components.WorkspaceDataBoundary', 'text_e177bbb93e')
    key = keyOrParams;
    if (typeof paramsOrFallback === 'string') {
      fallback = paramsOrFallback;
    } else if (typeof paramsOrFallback === 'object' && paramsOrFallback !== null) {
      actualParams = paramsOrFallback;
    }
  } else if (namespaceOrKey.includes('.')) {
    // Dotted key call:
    // e.g. t('errors.something_wrong', 'Something Went Wrong')
    // or t('components.Workspace.RecruitmentView.text_bulk_ats_import', 'Bulk ATS Import')
    // or t('common.welcome', { name: 'Alex' })
    // or t('common.welcome', 'Welcome {name}', { name: 'Alex' })
    const parts = namespaceOrKey.split('.');
    if (parts.length === 2) {
      namespace = parts[0];
      key = parts[1];
    } else {
      const lastPart = parts.pop()!;
      namespace = parts.join('.');
      key = lastPart;
    }

    if (typeof keyOrParams === 'string') {
      fallback = keyOrParams;
    } else if (typeof keyOrParams === 'object' && keyOrParams !== null) {
      actualParams = keyOrParams;
    }

    if (typeof paramsOrFallback === 'string') {
      fallback = paramsOrFallback;
    } else if (typeof paramsOrFallback === 'object' && paramsOrFallback !== null) {
      actualParams = paramsOrFallback;
    }
  } else {
    // Non-dotted call:
    // e.g. t('common', 'save')
    // or t('common', 'save', 'Save Now')
    // or t('common', 'welcome', { name: 'Alex' })
    // or t('Direct phrase without namespace')
    if (typeof keyOrParams === 'string') {
      key = keyOrParams;
      if (typeof paramsOrFallback === 'string') {
        fallback = paramsOrFallback;
      } else if (typeof paramsOrFallback === 'object' && paramsOrFallback !== null) {
        actualParams = paramsOrFallback;
      }
    } else if (typeof keyOrParams === 'object' && keyOrParams !== null) {
      actualParams = keyOrParams;
    }
  }

  // Case 2: Standard lookup (namespace + key)
  if (key) {
    let template =
      messages[namespace]?.[key] ??
      defaultMessages[namespace]?.[key];

    if (!template && namespaceOrKey.includes('.')) {
      // Also try direct dotted key lookup in messages (for flat dictionaries)
      template =
        messages[namespaceOrKey]?.[key] ??
        defaultMessages[namespaceOrKey]?.[key];
    }

    if (!template && namespaceOrKey.includes('.')) {
      // Nested keys deeper than namespace.key (e.g. navigation.menu.home.label): walk the path from the root.
      template = readNestedMessage(messages, namespaceOrKey) ?? readNestedMessage(defaultMessages, namespaceOrKey);
    }

    if (!template) {
      template = fallback || `${namespace}.${key}`;
    }

    const activeLocale = (messages.meta?.locale || defaultLocale) as SupportedLocale;
    if (activeLocale !== 'en' && publicTranslations[activeLocale]) {
      const translated =
        publicTranslations[activeLocale][template] ??
        Object.entries(publicTranslations[activeLocale]).find(
          ([k]) => k.toLowerCase() === template.toLowerCase(),
        )?.[1];
      if (translated) template = translated;
    }
    return formatMessage(template, actualParams, String(messages.meta?.locale || defaultLocale));
  }

  // Case 3: Direct or phrase lookup
  const query = namespace.trim();
  const activeLocale = (messages.meta?.locale || defaultLocale) as SupportedLocale;

  // 3a. Check public translations dictionary for current locale
  if (publicTranslations[activeLocale]?.[query]) {
    const template = publicTranslations[activeLocale][query];
    return formatMessage(template, actualParams, String(messages.meta?.locale || defaultLocale));
  }
  if (publicTranslations[activeLocale]) {
    const dict = publicTranslations[activeLocale];
    const ql = query.toLowerCase();
    for (const [k, v] of Object.entries(dict)) {
      if (k.toLowerCase() === ql) {
        return formatMessage(v, actualParams, String(messages.meta?.locale || defaultLocale));
      }
    }
  }

  // 3b. Check in publicStrings or publicContent
  const publicCandidate = messages.publicStrings?.[query] ?? (typeof messages.publicContent?.[query] === 'string' ? messages.publicContent[query] : undefined);
  if (publicCandidate) {
    return formatMessage(String(publicCandidate), actualParams, String(messages.meta?.locale || defaultLocale));
  }

  // 3c. Direct lookup in enums namespace
  if (messages.enums?.[query]) {
    return messages.enums[query];
  }

  const queryLower = query.toLowerCase();

  // 3c. Direct key match in any namespace (e.g. key is 'save' or 'dashboard')
  for (const [ns, dict] of Object.entries(messages)) {
    if (dict && typeof dict === 'object' && ns !== 'meta' && Object.hasOwn(dict, queryLower)) {
      const template = dict[queryLower];
      return formatMessage(template, actualParams, String(messages.meta?.locale || defaultLocale));
    }
  }

  // 3d. Reverse lookup from English text
  const reverseMap = getEnglishReverseMap();
  const candidates = reverseMap.get(queryLower) ?? [];
  const translated = (c: { namespace: string; key: string }) => { const v = messages[c.namespace]?.[c.key]; return typeof v === "string" && v !== defaultMessages[c.namespace]?.[c.key]; };
  const found = [...candidates].reverse().find(translated) ?? candidates[candidates.length - 1];
  if (found) {
    const template = messages[found.namespace]?.[found.key] ?? defaultMessages[found.namespace]?.[found.key];
    if (template) {
      return formatMessage(template, actualParams, String(messages.meta?.locale || defaultLocale));
    }
  }

  // 3e. If not found, return the clean string formatted with params
  return formatMessage(query, actualParams, String(messages.meta?.locale || defaultLocale));
}

/** Server/static fallback. Client components use useTranslation for locale updates. */
export const t = (
  namespaceOrKey: string,
  keyOrParams?: string | TranslationParams,
  params?: TranslationParams,
) => translate(defaultMessages, namespaceOrKey, keyOrParams, params);

export default t;

