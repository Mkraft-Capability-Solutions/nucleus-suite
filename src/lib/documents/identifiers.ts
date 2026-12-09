/**
 * Indian company identifiers: format checks, the GSTIN check character and the cross-company uniqueness rule.
 * Pure. A company's identifiers live on its legal entity (`legal_entities.attributes`).
 */

export const IDENTIFIER_KEYS = ["cin", "pan", "tan", "gstin", "pf_code", "esi_code", "pt_registration"] as const;
export type IdentifierKey = (typeof IDENTIFIER_KEYS)[number];

/** GST state code by the two-letter state code used in CINs and PF codes. */
export const GST_STATE_CODE: Readonly<Record<string, string>> = { KA: "29", TG: "36", MH: "27", TN: "33", DL: "07", GJ: "24" };

const PATTERNS: Record<IdentifierKey, RegExp> = {
  cin: /^[LU]\d{5}[A-Z]{2}\d{4}(PLC|PTC|GAP|GAT|NPL|OPC|FTC|FLC|ULL|ULT|SGC)\d{6}$/,
  pan: /^[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]$/,
  tan: /^[A-Z]{4}\d{5}[A-Z]$/,
  gstin: /^\d{2}[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
  pf_code: /^[A-Z]{2}\/[A-Z]{3}\/\d{7}$/,
  esi_code: /^\d{17}$/,
  pt_registration: /^\d{11}[A-Z]?$/,
};

export function isValidIdentifier(key: IdentifierKey, value: string): boolean {
  return PATTERNS[key].test(value);
}

const CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The 15th GSTIN character for its first 14. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  [...first14].forEach((char, index) => {
    const code = CHARSET.indexOf(char) * (index % 2 === 0 ? 1 : 2);
    sum += Math.floor(code / 36) + (code % 36);
  });
  return CHARSET[(36 - (sum % 36)) % 36] as string;
}

/** state code + PAN + entity number + "Z" + check character. */
export function buildGstin(stateCode: string, pan: string, entityNumber = 1): string {
  const first14 = `${stateCode}${pan}${entityNumber}Z`;
  return `${first14}${gstinCheckChar(first14)}`;
}

export type CompanyIdentifiers = { slug: string; values: Partial<Record<IdentifierKey, string | null | undefined>> };

/** Every identifier value that more than one company carries, so a seed or edit that copies one company's codes fails loudly. */
export function findSharedIdentifiers(companies: readonly CompanyIdentifiers[]): Array<{ key: IdentifierKey; value: string; slugs: string[] }> {
  const seen = new Map<string, string[]>();
  for (const company of companies) {
    for (const key of IDENTIFIER_KEYS) {
      const value = company.values[key]?.trim().toUpperCase();
      if (!value) continue;
      const id = `${key}\u0000${value}`;
      seen.set(id, [...(seen.get(id) ?? []), company.slug]);
    }
  }
  return [...seen.entries()].filter(([, slugs]) => slugs.length > 1).map(([id, slugs]) => {
    const [key, value] = id.split("\u0000") as [IdentifierKey, string];
    return { key, value, slugs };
  });
}

/** Problems with one company's identifiers: wrong format, or a GSTIN whose state code or PAN part disagrees with the record. */
export function identifierProblems(values: CompanyIdentifiers["values"], state: string | null): string[] {
  const problems: string[] = [];
  for (const key of IDENTIFIER_KEYS) {
    const value = values[key];
    if (!value) { problems.push(`${key} missing`); continue; }
    if (!isValidIdentifier(key, value)) problems.push(`${key} format`);
  }
  const gstin = values.gstin;
  if (gstin && values.pan && gstin.slice(2, 12) !== values.pan) problems.push("gstin does not contain the PAN");
  if (gstin && state && GST_STATE_CODE[state] && gstin.slice(0, 2) !== GST_STATE_CODE[state]) problems.push("gstin state code");
  return problems;
}
