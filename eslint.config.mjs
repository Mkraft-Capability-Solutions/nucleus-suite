import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import tseslint from "typescript-eslint";

// Owner rule: no inline CSS. A JSX `style` object may only carry CSS custom properties (`--*`) that a CSS-module class
// consumes; every other declaration belongs in a CSS module. Shared by every `no-restricted-syntax` block below.
const NO_INLINE_STYLE_MESSAGE = "No inline CSS: move the declaration to a CSS-module class; only a CSS custom property (--name) may be set in a style prop.";
const noInlineStyle = [
  { selector: "JSXAttribute[name.name='style'] ObjectExpression > Property[key.type='Identifier']", message: NO_INLINE_STYLE_MESSAGE },
  { selector: "JSXAttribute[name.name='style'] ObjectExpression > Property[key.type='Literal']:not([key.value=/^--/])", message: NO_INLINE_STYLE_MESSAGE },
  { selector: "JSXAttribute[name.name='style'] ObjectExpression > Property[computed=true]", message: NO_INLINE_STYLE_MESSAGE },
  { selector: "JSXAttribute[name.name='style'] ObjectExpression > SpreadElement", message: NO_INLINE_STYLE_MESSAGE },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "docs/to-delete/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    "test-results/**",
    "playwright-report/**",
    ".netlify/**",
    // Private, git-ignored helper folders and generated test output are not part of the app.
    "internal-*/**",
    "reports/**",
  ]),
  // ES-module TypeScript files (`.mts`, including `.d.mts` declarations beside `.mjs` scripts) use the TypeScript parser too.
  { files: ["**/*.mts", "**/*.cts"], languageOptions: { parser: tseslint.parser } },
  {
    files: ["src/**/*.{js,jsx,ts,tsx}"],
    ignores: ["**/*.test.*", "**/*.stories.tsx"],
    rules: { "no-restricted-syntax": ["error", ...noInlineStyle] },
  },
  // Localized surfaces: user-facing text comes from the locale files (11 locales), never from JSX literals.
  {
    files: [
      "src/components/Platform/**/*.tsx",
      "src/modules/core-hr/**/*.tsx",
      "src/modules/shell/**/*.tsx",
      "src/modules/dashboards/**/*.tsx",
      "src/modules/assistant/**/*.tsx",
      "src/components/Entitlements/**/*.tsx",
      "src/components/People/CareerHistory.tsx",
      "src/components/People/GroupStructurePanel.tsx",
    ],
    ignores: ["**/*.test.tsx", "**/*.stories.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noInlineStyle,
        { selector: "JSXText[value=/[A-Za-z]{3}/]", message: "Literal JSX text: resolve it from the locale files with t(namespace, key)." },
        { selector: "JSXAttribute[name.name=/^(placeholder|title|aria-label|alt|label)$/] > Literal[value=/[A-Za-z]{3}/]", message: "Literal attribute text: resolve it from the locale files with t(namespace, key)." },
      ],
    },
  },
]);

export default eslintConfig;
