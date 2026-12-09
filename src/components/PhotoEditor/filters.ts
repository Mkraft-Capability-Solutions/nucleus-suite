/**
 * Colour adjustments. The preview uses the CSS `filter` string; the export applies the same maths
 * to pixels (Filter Effects spec, brightness → contrast → saturate) so the saved file matches the
 * preview in every browser, including ones without CanvasRenderingContext2D.filter.
 */

export type Adjustments = { brightness: number; contrast: number; saturation: number };

/** Percent values; 100 = unchanged. */
export const NEUTRAL_ADJUSTMENTS: Adjustments = { brightness: 100, contrast: 100, saturation: 100 };
export const ADJUSTMENT_RANGE = { min: 0, max: 200, step: 1 } as const;
export const ADJUSTMENT_KEYS = ["brightness", "contrast", "saturation"] as const;

export function isNeutral(adj: Adjustments): boolean {
  return adj.brightness === 100 && adj.contrast === 100 && adj.saturation === 100;
}

export function cssFilter(adj: Adjustments): string {
  return isNeutral(adj) ? "none" : `brightness(${adj.brightness}%) contrast(${adj.contrast}%) saturate(${adj.saturation}%)`;
}

/** Saturation matrix from the Filter Effects spec (feColorMatrix type="saturate"). */
export function saturateMatrix(s: number): number[] {
  return [
    0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
  ];
}

const clampByte = (value: number) => (value < 0 ? 0 : value > 255 ? 255 : value);

/** Applies the adjustments to RGBA pixels in place (alpha untouched). Returns the same array. */
export function applyAdjustments(pixels: Uint8ClampedArray, adj: Adjustments): Uint8ClampedArray {
  if (isNeutral(adj)) return pixels;
  const b = adj.brightness / 100;
  const c = adj.contrast / 100;
  const offset = (0.5 - 0.5 * c) * 255;
  const m = saturateMatrix(adj.saturation / 100);
  for (let i = 0; i < pixels.length; i += 4) {
    // Each CSS filter function clamps its result before the next one runs.
    let r = clampByte(pixels[i] * b), g = clampByte(pixels[i + 1] * b), bl = clampByte(pixels[i + 2] * b);
    r = clampByte(r * c + offset); g = clampByte(g * c + offset); bl = clampByte(bl * c + offset);
    pixels[i] = m[0] * r + m[1] * g + m[2] * bl;
    pixels[i + 1] = m[3] * r + m[4] * g + m[5] * bl;
    pixels[i + 2] = m[6] * r + m[7] * g + m[8] * bl;
  }
  return pixels;
}

/** Encoding qualities tried in turn until the file fits the size limit. */
export const QUALITY_STEPS = [0.9, 0.82, 0.74, 0.66, 0.58, 0.5, 0.42] as const;
/** Each further attempt shrinks the pixel size by this factor once quality alone is not enough. */
export const DOWNSCALE_STEP = 0.8;
