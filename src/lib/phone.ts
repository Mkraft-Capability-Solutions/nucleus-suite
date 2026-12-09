/**
 * Phone numbers with a country calling code. Pure helpers shared by every phone field: what the person may type,
 * whether it is a usable number, and which country the calling code belongs to (for the flag beside the field).
 *
 * A number is stored as typed after tidying: `+<country code><number>` for an international number, or a plain
 * 10-digit number, which is read as the default country's (India) for backwards compatibility with existing records.
 */

/** Calling code → ISO 3166-1 region. Shared codes list the main country (+1 United States, +7 Russia, +44 United Kingdom). */
export const CALLING_CODES: Readonly<Record<string, string>> = {
  "1": "US", "7": "RU", "20": "EG", "27": "ZA", "30": "GR", "31": "NL", "32": "BE", "33": "FR", "34": "ES", "36": "HU", "39": "IT",
  "40": "RO", "41": "CH", "43": "AT", "44": "GB", "45": "DK", "46": "SE", "47": "NO", "48": "PL", "49": "DE", "51": "PE", "52": "MX",
  "53": "CU", "54": "AR", "55": "BR", "56": "CL", "57": "CO", "58": "VE", "60": "MY", "61": "AU", "62": "ID", "63": "PH", "64": "NZ",
  "65": "SG", "66": "TH", "81": "JP", "82": "KR", "84": "VN", "86": "CN", "90": "TR", "91": "IN", "92": "PK", "93": "AF", "94": "LK",
  "95": "MM", "98": "IR", "211": "SS", "212": "MA", "213": "DZ", "216": "TN", "218": "LY", "220": "GM", "221": "SN", "223": "ML",
  "224": "GN", "225": "CI", "226": "BF", "227": "NE", "228": "TG", "229": "BJ", "230": "MU", "231": "LR", "232": "SL", "233": "GH",
  "234": "NG", "235": "TD", "237": "CM", "241": "GA", "242": "CG", "243": "CD", "244": "AO", "248": "SC", "249": "SD", "250": "RW",
  "251": "ET", "252": "SO", "253": "DJ", "254": "KE", "255": "TZ", "256": "UG", "257": "BI", "258": "MZ", "260": "ZM", "261": "MG",
  "263": "ZW", "264": "NA", "265": "MW", "266": "LS", "267": "BW", "268": "SZ", "351": "PT", "352": "LU", "353": "IE", "354": "IS",
  "355": "AL", "356": "MT", "357": "CY", "358": "FI", "359": "BG", "370": "LT", "371": "LV", "372": "EE", "373": "MD", "374": "AM",
  "375": "BY", "376": "AD", "377": "MC", "380": "UA", "381": "RS", "382": "ME", "385": "HR", "386": "SI", "387": "BA", "389": "MK",
  "420": "CZ", "421": "SK", "423": "LI", "501": "BZ", "502": "GT", "503": "SV", "504": "HN", "505": "NI", "506": "CR", "507": "PA",
  "509": "HT", "591": "BO", "592": "GY", "593": "EC", "595": "PY", "597": "SR", "598": "UY", "670": "TL", "673": "BN", "675": "PG",
  "679": "FJ", "852": "HK", "853": "MO", "855": "KH", "856": "LA", "880": "BD", "886": "TW", "960": "MV", "961": "LB", "962": "JO",
  "963": "SY", "964": "IQ", "965": "KW", "966": "SA", "967": "YE", "968": "OM", "970": "PS", "971": "AE", "972": "IL", "973": "BH",
  "974": "QA", "975": "BT", "976": "MN", "977": "NP", "992": "TJ", "993": "TM", "994": "AZ", "995": "GE", "996": "KG", "998": "UZ",
};

export const DEFAULT_PHONE_REGION = "IN";
export const DEFAULT_CALLING_CODE = "91";
export const PHONE_INPUT_MAX = 24;
const MIN_DIGITS = 8;
const MAX_DIGITS = 15;
const MAX_CODE_LENGTH = 3;

export type PhoneCountry = { region: string; callingCode: string; national: string };

/** What a phone field accepts while typing: digits, one leading +, spaces, brackets, dots and hyphens. */
export function tidyPhoneInput(value: string): string {
  const kept = value.replace(/[^\d+\s().-]/g, "").replace(/(?!^)\+/g, "").replace(/\s{2,}/g, " ");
  return kept.slice(0, PHONE_INPUT_MAX);
}

/** Digits only, with a leading + kept; an international 00 prefix is read as +. */
export function compactPhone(value: string): string {
  const trimmed = value.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return `+${digits}`;
  if (trimmed.startsWith("00") && digits.length > MIN_DIGITS + 2) return `+${digits.slice(2)}`;
  return digits;
}

/** The country a number belongs to: by its calling code, or the default country for a plain 10-digit number. */
export function phoneCountry(value: string | null | undefined): PhoneCountry | null {
  const compact = compactPhone(value ?? "");
  if (compact.startsWith("+")) {
    const digits = compact.slice(1);
    for (let length = MAX_CODE_LENGTH; length >= 1; length -= 1) {
      const region = CALLING_CODES[digits.slice(0, length)];
      if (region) return { region, callingCode: digits.slice(0, length), national: digits.slice(length) };
    }
    return null;
  }
  const national = compact.length === 11 && compact.startsWith("0") ? compact.slice(1) : compact;
  return /^[6-9]\d{9}$/.test(national) ? { region: DEFAULT_PHONE_REGION, callingCode: DEFAULT_CALLING_CODE, national } : null;
}

/**
 * A usable number: `+` with a known country code and 8 to 15 digits in all (ten digits after +91 for India), or a
 * plain 10-digit Indian mobile number.
 */
export function isValidPhone(value: string | null | undefined): boolean {
  const compact = compactPhone(value ?? "");
  const country = phoneCountry(compact);
  if (!country) return false;
  // India: ten digits after the code (mobiles and landlines with their area code alike).
  if (country.region === DEFAULT_PHONE_REGION) return /^\d{10}$/.test(country.national);
  const digits = compact.replace(/\D/g, "").length;
  return digits >= MIN_DIGITS && digits <= MAX_DIGITS && country.national.length >= 4;
}

/** The flag of an ISO region as regional-indicator letters (shown as a flag where the font has one, else the letters). */
export function flagEmoji(region: string): string {
  const REGIONAL_INDICATOR_A = 0x1f1e6;
  return /^[A-Z]{2}$/.test(region) ? String.fromCodePoint(...[...region].map((letter) => REGIONAL_INDICATOR_A + letter.charCodeAt(0) - 65)) : "";
}
