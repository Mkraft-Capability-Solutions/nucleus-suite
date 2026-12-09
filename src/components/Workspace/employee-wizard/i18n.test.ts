import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { picklists, type PicklistCode } from "@/lib/picklists";
import { ROW_GROUPS, SECTIONS, WIZARD_NS } from "./fields";
import { RESUME_DOC_NOTE, RESUME_EXTRA_LABEL, RESUME_FAILURE_LABEL, RESUME_OCR_NOTE } from "./resumeLabels";
import { WIZARD_GROUPS } from "./steps";

/**
 * Every locale key the Add employee wizard renders must exist in all 11 locales, so no label, hint,
 * option or validation message falls back to the English text written in code. Keys come from the
 * field, row and group definitions, the label tables, and the literal `k("…")` / `t(`${WIZARD_NS}.…`)`
 * calls in the wizard's source files.
 */

const LOCALES = ["en", "hi", "mr", "ta", "te", "bn", "es", "fr", "de", "ja", "ar"] as const;
/** Namespace of `picklistOptions` (onboarding/picklistOptions.ts): `${code}_${value}` keys. */
const PICKLIST_NS = "components.Workspace.Picklists";

const workspaceDir = path.resolve(__dirname, "..");
const wizardDir = __dirname;
const SOURCES = [
  path.join(workspaceDir, "EmployeeCreationWizard.tsx"),
  ...fs.readdirSync(wizardDir).filter((file) => /\.tsx?$/.test(file) && !file.endsWith(".test.ts")).map((file) => path.join(wizardDir, file)),
];

/** Keys passed as string literals: `k("key", …)` and `t(`${WIZARD_NS}.key`, …)` (also `${NS}` in validation.ts). */
function literalKeys(): Set<string> {
  const keys = new Set<string>();
  for (const file of SOURCES) {
    const source = fs.readFileSync(file, "utf8");
    for (const match of source.matchAll(/\bk\(\s*"([^"]+)"/g)) keys.add(match[1]!);
    for (const match of source.matchAll(/\bt\(\s*`\$\{(?:WIZARD_NS|NS)\}\.([A-Za-z0-9_-]+)`/g)) keys.add(match[1]!);
  }
  return keys;
}

/** Keys that come from the typed definitions (fields, hints, enum options, rows, groups, label tables). */
function definitionKeys(): Set<string> {
  const keys = new Set<string>();
  for (const section of SECTIONS) {
    keys.add(section.titleKey);
    for (const field of section.fields) {
      keys.add(field.labelKey);
      if (field.hintKey) keys.add(field.hintKey);
      if (field.options?.kind === "enum") for (const option of field.options.values) keys.add(option.labelKey);
    }
  }
  for (const group of ROW_GROUPS) {
    keys.add(group.titleKey);
    keys.add(group.addKey);
    for (const field of group.fields) keys.add(field.labelKey);
  }
  for (const group of WIZARD_GROUPS) keys.add(group.titleKey);
  for (const [key] of [...Object.values(RESUME_FAILURE_LABEL), ...Object.values(RESUME_EXTRA_LABEL), RESUME_DOC_NOTE, RESUME_OCR_NOTE]) keys.add(key);
  return keys;
}

function picklistKeys(): Set<string> {
  const codes = new Set<PicklistCode>();
  for (const section of SECTIONS) for (const field of section.fields) if (field.options?.kind === "picklist") codes.add(field.options.code);
  for (const group of ROW_GROUPS) for (const field of group.fields) if (field.options) codes.add(field.options);
  return new Set([...codes].flatMap((code) => picklists[code].values.map((entry) => `${code}_${entry.value}`)));
}

const localeFile = (locale: string) => path.resolve(__dirname, "../../../locales", locale, "interface.json");
const namespaces = new Map(LOCALES.map((locale) => {
  const data = JSON.parse(fs.readFileSync(localeFile(locale), "utf8")) as Record<string, Record<string, unknown>>;
  return [locale, { wizard: data[WIZARD_NS] ?? {}, picklists: data[PICKLIST_NS] ?? {} }] as const;
}));

/** ICU argument names in a message (`{n}`, `{n, plural, …}`), not the text inside plural branches. */
function argumentsOf(message: string): string {
  return [...new Set([...message.matchAll(/\{\s*([A-Za-z][A-Za-z0-9_]*)\s*(?:,\s*(plural|select)\s*,|\})/g)].map((match) => `${match[1]}${match[2] ? `:${match[2]}` : ""}`))].sort().join(",");
}

const WIZARD_KEYS = [...new Set([...literalKeys(), ...definitionKeys()])].sort();
const PICKLIST_KEYS = [...picklistKeys()].sort();

describe("employee wizard locale keys", () => {
  it("collects the keys the wizard renders", () => {
    expect(literalKeys().size).toBeGreaterThan(80);
    expect(WIZARD_KEYS).toEqual(expect.arrayContaining(["back", "next", "step_resume", "f_first_name", "err_required", "cur_option", "wc_det", "resume_read_failed", "x_linkedin"]));
    expect(PICKLIST_KEYS).toEqual(expect.arrayContaining(["PL_GENDER_female", "PL_EDUCATION_LEVEL_graduate", "PL_NOMINEE_SCHEME_gratuity"]));
  });

  for (const locale of LOCALES) {
    it(`${locale} defines every wizard key with the same ICU arguments as en`, () => {
      const own = namespaces.get(locale)!.wizard; // every locale in LOCALES was loaded above
      const en = namespaces.get("en")!.wizard;
      const missing = WIZARD_KEYS.filter((key) => typeof own[key] !== "string" || !String(own[key]).trim());
      expect(missing).toEqual([]);
      const mismatched = WIZARD_KEYS.filter((key) => argumentsOf(String(own[key])) !== argumentsOf(String(en[key])));
      expect(mismatched).toEqual([]);
    });

    it(`${locale} defines every picklist option the wizard offers`, () => {
      const own = namespaces.get(locale)!.picklists; // every locale in LOCALES was loaded above
      expect(PICKLIST_KEYS.filter((key) => typeof own[key] !== "string" || !String(own[key]).trim())).toEqual([]);
    });
  }
});
