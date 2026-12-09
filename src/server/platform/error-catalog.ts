/**
 * Error catalog: problem codes whose `details[].issue` values map to a localized message key
 * (src/locales/<lang>/errors.json, ICU placeholders such as {used} and {limit}).
 * Clients resolve `details[].messageKey` first and fall back to the English `message`.
 */
export const ERROR_CATALOG = {
  PAYLOAD_TOO_LARGE: { status: 413, messageKeys: { file_too_large: "errors.documents_file_too_large" } },
  QUOTA_EXCEEDED: { status: 413, messageKeys: { employee_quota: "errors.documents_employee_quota", tenant_quota: "errors.documents_tenant_quota" } },
} as const satisfies Record<string, { status: number; messageKeys: Record<string, string> }>;

export type CatalogCode = keyof typeof ERROR_CATALOG;

/** Localization key for a catalogued code and issue, or undefined when the pair is not catalogued. */
export function messageKeyFor(code: string, issue: string): string | undefined {
  const entry = (ERROR_CATALOG as Record<string, { messageKeys: Record<string, string> } | undefined>)[code];
  return entry?.messageKeys[issue];
}
