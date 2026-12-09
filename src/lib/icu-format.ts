/**
 * Minimal ICU MessageFormat support for the translator: `{name}`, `{n, plural, =0 {…} one {# item} other {# items}}`
 * and `{key, select, a {…} other {…}}`, nested to any depth. Plural categories come from `Intl.PluralRules` for
 * the locale, and `#` is the locale-formatted number. Unknown arguments are left as written so a missing parameter
 * is visible in review rather than silently blank.
 */
export type MessageParams = Record<string, string | number>;

/** Index of the brace that closes the one opened at `open`, or -1. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let index = open; index < text.length; index += 1) {
    if (text[index] === "{") depth += 1;
    else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** Parses `one {…} other {…}` into a map of selector → message body. */
function options(body: string): Map<string, string> {
  const result = new Map<string, string>();
  let index = 0;
  while (index < body.length) {
    const open = body.indexOf("{", index);
    if (open < 0) break;
    const key = body.slice(index, open).trim();
    const end = closing(body, open);
    if (end < 0) break;
    if (key) result.set(key, body.slice(open + 1, end));
    index = end + 1;
  }
  return result;
}

export function formatMessage(template: string, params: MessageParams, locale = "en"): string {
  let output = "";
  let index = 0;
  while (index < template.length) {
    const open = template.indexOf("{", index);
    if (open < 0) { output += template.slice(index); break; }
    output += template.slice(index, open);
    const end = closing(template, open);
    if (end < 0) { output += template.slice(open); break; }
    const inner = template.slice(open + 1, end);
    const firstComma = inner.indexOf(",");
    const name = (firstComma < 0 ? inner : inner.slice(0, firstComma)).trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) { output += template.slice(open, end + 1); index = end + 1; continue; }
    if (firstComma < 0) {
      output += Object.hasOwn(params, name) ? String(params[name]) : `{${name}}`;
      index = end + 1;
      continue;
    }
    const rest = inner.slice(firstComma + 1);
    const secondComma = rest.indexOf(",");
    const kind = (secondComma < 0 ? rest : rest.slice(0, secondComma)).trim();
    const body = secondComma < 0 ? "" : rest.slice(secondComma + 1);
    if (!Object.hasOwn(params, name) || (kind !== "plural" && kind !== "select")) { output += template.slice(open, end + 1); index = end + 1; continue; }
    const value = params[name];
    const choices = options(body);
    let chosen: string | undefined;
    if (kind === "plural") {
      const count = Number(value);
      chosen = choices.get(`=${count}`) ?? choices.get(new Intl.PluralRules(locale).select(count)) ?? choices.get("other");
      if (chosen !== undefined) {
        const formatted = new Intl.NumberFormat(locale).format(count);
        // `#` belongs to this plural only; nested arguments are formatted by the recursive call below.
        chosen = chosen.replace(/#/g, formatted);
      }
    } else {
      chosen = choices.get(String(value)) ?? choices.get("other");
    }
    output += chosen === undefined ? "" : formatMessage(chosen, params, locale);
    index = end + 1;
  }
  return output;
}
