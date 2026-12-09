import { SALARY_CURRENCY_CODES } from "@/lib/currencies";

/**
 * ISO reference codes for the Employee master selects. Codes are the stable values the API stores;
 * display names come from the browser's CLDR data (Intl.DisplayNames) in the viewer's locale, so no
 * country or currency name is hardcoded here.
 */

/** ISO 3166-1 alpha-2 officially assigned codes. */
export const ISO_COUNTRY_CODES: readonly string[] = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT " +
  "MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW " +
  "SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG " +
  "UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");

/** Salary currencies the platform formats (src/lib/currencies.ts) are the selectable ISO 4217 codes. */
export const ISO_CURRENCY_CODES: readonly string[] = SALARY_CURRENCY_CODES;

type DisplayKind = "region" | "currency";
const displayCache = new Map<string, Intl.DisplayNames | null>();

function displayNames(locale: string, kind: DisplayKind): Intl.DisplayNames | null {
  const cacheKey = `${locale}:${kind}`;
  if (!displayCache.has(cacheKey)) {
    let names: Intl.DisplayNames | null = null;
    try {
      names = new Intl.DisplayNames([locale], { type: kind, fallback: "code" });
    } catch {
      names = null; // Unsupported locale in this runtime: callers show the ISO code.
    }
    displayCache.set(cacheKey, names);
  }
  return displayCache.get(cacheKey) ?? null;
}

export function countryName(code: string, locale: string): string {
  return displayNames(locale, "region")?.of(code) ?? code;
}

export function currencyName(code: string, locale: string): string {
  return displayNames(locale, "currency")?.of(code) ?? code;
}

/** Options sorted by localized name; a stored code outside the list is kept so it is never silently lost. */
export function isoOptions(codes: readonly string[], kind: DisplayKind, locale: string, current: string): Array<{ code: string; label: string }> {
  const all = current && !codes.includes(current) ? [current, ...codes] : [...codes];
  const name = kind === "region" ? countryName : currencyName;
  const collator = new Intl.Collator(locale);
  return all.map((code) => ({ code, label: `${name(code, locale)} (${code})` })).sort((a, b) => collator.compare(a.label, b.label));
}
