/**
 * Colour tokens for surfaces that cannot read CSS variables: generated PDFs, spreadsheet XML, standalone print
 * windows, SVG data URIs and canvas. Values come from the typed design-token build (@nucleus/design-tokens
 * themes.json, default theme, light mode: documents are printed on white paper), never from literals here.
 * In the browser, `readTokenColor` prefers the live computed value of a CSS custom property so on-screen art follows
 * the viewer's theme.
 */
import themes from "@nucleus/design-tokens/themes.json";
import type { ColorTokenName, ThemeMode } from "@nucleus/design-tokens";

type TokenEntry = { hex: string };
type ThemeEntry = { id: string } & Record<ThemeMode, Record<string, TokenEntry>>;

const THEME_LIST = themes.themes as unknown as readonly ThemeEntry[];
const DEFAULT_THEME = THEME_LIST.find((theme) => theme.id === themes.defaultThemeId) ?? THEME_LIST[0];

/** sRGB channels in 0..1. */
export type TokenRgb = readonly [number, number, number];

function hexChannels(hex: string): { rgb: TokenRgb; alpha: number } {
  const body = hex.replace(/^#/, "");
  const channel = (index: number) => parseInt(body.slice(index * 2, index * 2 + 2), 16) / 255;
  return { rgb: [channel(0), channel(1), channel(2)], alpha: body.length === 8 ? channel(3) : 1 };
}

function toHex(rgb: TokenRgb): string {
  return `#${rgb.map((value) => Math.round(Math.min(1, Math.max(0, value)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** Raw token value (`#rrggbb` or `#rrggbbaa`) of the default theme. */
export function tokenHex(name: ColorTokenName, mode: ThemeMode = "light"): string {
  const entry = DEFAULT_THEME?.[mode]?.[name];
  if (!entry) throw new Error(`design token missing: ${name} (${mode})`);
  return entry.hex;
}

/** The token as an opaque colour, translucent tokens composited over the `surface` token (for PDF and Excel). */
export function opaqueTokenRgb(name: ColorTokenName, mode: ThemeMode = "light"): TokenRgb {
  const { rgb, alpha } = hexChannels(tokenHex(name, mode));
  if (alpha >= 1) return rgb;
  const base = hexChannels(tokenHex("surface", mode)).rgb;
  return [0, 1, 2].map((index) => rgb[index] * alpha + base[index] * (1 - alpha)) as unknown as TokenRgb;
}

/** Opaque `#rrggbb` of a token. */
export function opaqueTokenHex(name: ColorTokenName, mode: ThemeMode = "light"): string {
  return toHex(opaqueTokenRgb(name, mode));
}

/**
 * Live value of a CSS custom property (e.g. `--signal`) on the document, or the typed default token when not in a
 * browser or the property is unset.
 */
export function readTokenColor(cssVar: string, fallback: ColorTokenName, element?: Element): string {
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const value = getComputedStyle(element ?? document.documentElement).getPropertyValue(cssVar).trim();
    if (value) return value;
  }
  return tokenHex(fallback);
}
