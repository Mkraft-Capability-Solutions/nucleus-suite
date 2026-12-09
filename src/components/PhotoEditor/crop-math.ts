/**
 * Pure geometry for the photo editor. The "frame" is the image after quarter-turn rotation (its
 * oriented size); crop rectangles are fractions (0..1) of that frame so they survive preview
 * resizing. Aspect ratios are width / height in real pixels.
 */

export type Size = { width: number; height: number };
export type CropRect = { x: number; y: number; w: number; h: number };
export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export type AspectPreset = "free" | "square" | "portrait" | "wide" | "circle";

/** Width / height for each preset; null = free. The circle crop is square. */
export const ASPECT_RATIOS: Record<AspectPreset, number | null> = { free: null, square: 1, portrait: 4 / 5, wide: 16 / 9, circle: 1 };
export const ASPECT_PRESETS = Object.keys(ASPECT_RATIOS) as AspectPreset[];

/** Smallest crop side as a fraction of the frame. */
export const MIN_CROP = 0.05;
/** Fine straighten range in degrees (either side). */
export const MAX_STRAIGHTEN = 45;
export const MAX_ZOOM = 5;
/** Keyboard nudge as a fraction of the frame; Shift multiplies by NUDGE_FAST. */
export const NUDGE_STEP = 0.01;
export const NUDGE_FAST = 10;

export const OUTPUT_LIMITS = { photo: 1024, avatar: 512 } as const;
export type OutputKind = keyof typeof OUTPUT_LIMITS;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Quarter turns normalised to 0..3. */
export function normaliseQuarter(turns: number): number {
  return ((Math.round(turns) % 4) + 4) % 4;
}

/** Size of the image after `turns` quarter rotations. */
export function orientedSize(natural: Size, turns: number): Size {
  return normaliseQuarter(turns) % 2 === 0 ? { ...natural } : { width: natural.height, height: natural.width };
}

/**
 * Scale needed so an image rotated by `degrees` still covers its own unrotated frame (no empty corners).
 */
export function coverScale(frame: Size, degrees: number): number {
  const a = Math.abs((degrees * Math.PI) / 180);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return Math.max((frame.width * cos + frame.height * sin) / frame.width, (frame.width * sin + frame.height * cos) / frame.height);
}

/** Converts a pixel aspect ratio to the fractional ratio (w/h in frame fractions). */
function fractionalRatio(ratio: number, frame: Size): number {
  return ratio * (frame.height / frame.width);
}

/** The largest centred crop with the given ratio (or the whole frame for free). */
export function initialCrop(frame: Size, ratio: number | null): CropRect {
  if (!ratio) return { x: 0, y: 0, w: 1, h: 1 };
  const r = fractionalRatio(ratio, frame);
  const w = r >= 1 ? 1 : r;
  const h = r >= 1 ? 1 / r : 1;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** Keeps a rectangle inside the frame and at least MIN_CROP in size. */
export function clampRect(rect: CropRect): CropRect {
  const w = clamp(rect.w, MIN_CROP, 1);
  const h = clamp(rect.h, MIN_CROP, 1);
  return { x: clamp(rect.x, 0, 1 - w), y: clamp(rect.y, 0, 1 - h), w, h };
}

/** Moves a crop by a fractional delta, staying inside the frame. */
export function moveRect(rect: CropRect, dx: number, dy: number): CropRect {
  return clampRect({ ...rect, x: rect.x + dx, y: rect.y + dy });
}

/** Re-fits a crop to a new ratio around its centre. */
export function applyRatio(rect: CropRect, ratio: number | null, frame: Size): CropRect {
  if (!ratio) return clampRect(rect);
  const r = fractionalRatio(ratio, frame);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  let w = Math.sqrt(rect.w * rect.h * r);
  let h = w / r;
  const fit = Math.min(1, 1 / w, 1 / h);
  w *= fit; h *= fit;
  return clampRect({ x: cx - w / 2, y: cy - h / 2, w, h });
}

/**
 * Resizes a crop by dragging one handle by a fractional delta. With a ratio the opposite edge or
 * corner stays fixed and the box keeps its ratio, shrinking if it would leave the frame.
 */
export function resizeRect(rect: CropRect, handle: Handle, dx: number, dy: number, ratio: number | null, frame: Size): CropRect {
  let left = rect.x, top = rect.y, right = rect.x + rect.w, bottom = rect.y + rect.h;
  if (handle.includes("w")) left = clamp(left + dx, 0, right - MIN_CROP);
  if (handle.includes("e")) right = clamp(right + dx, left + MIN_CROP, 1);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - MIN_CROP);
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + MIN_CROP, 1);
  if (!ratio) return clampRect({ x: left, y: top, w: right - left, h: bottom - top });

  const r = fractionalRatio(ratio, frame);
  const horizontal = handle === "e" || handle === "w";
  const vertical = handle === "n" || handle === "s";
  let w = right - left, h = bottom - top;
  if (horizontal) h = w / r;
  else if (vertical) w = h * r;
  else if (w / h > r) h = w / r; else w = h * r;

  // Anchor: the fixed side(s); centre on the free axis for edge handles.
  const anchorX = handle.includes("w") ? rect.x + rect.w : handle.includes("e") ? rect.x : rect.x + rect.w / 2;
  const anchorY = handle.includes("n") ? rect.y + rect.h : handle.includes("s") ? rect.y : rect.y + rect.h / 2;
  const roomX = handle.includes("w") ? anchorX : handle.includes("e") ? 1 - anchorX : 2 * Math.min(anchorX, 1 - anchorX);
  const roomY = handle.includes("n") ? anchorY : handle.includes("s") ? 1 - anchorY : 2 * Math.min(anchorY, 1 - anchorY);
  const fit = Math.min(1, roomX / w, roomY / h);
  w *= fit; h *= fit;
  if (w < MIN_CROP || h < MIN_CROP) return rect;
  const x = handle.includes("w") ? anchorX - w : handle.includes("e") ? anchorX : anchorX - w / 2;
  const y = handle.includes("n") ? anchorY - h : handle.includes("s") ? anchorY : anchorY - h / 2;
  return clampRect({ x, y, w, h });
}

/**
 * Zoom = how much smaller the crop is than the largest crop of the same shape. Returns the crop
 * for `zoom` (>= 1) around the current centre.
 */
export function zoomRect(rect: CropRect, zoom: number, ratio: number | null, frame: Size): CropRect {
  const base = ratio ? initialCrop(frame, ratio) : { x: 0, y: 0, w: 1, h: 1 };
  const z = clamp(zoom, 1, MAX_ZOOM);
  const shape = ratio ? { w: base.w, h: base.h } : { w: rect.w / Math.max(rect.w, rect.h), h: rect.h / Math.max(rect.w, rect.h) };
  const w = Math.max(MIN_CROP, shape.w / z);
  const h = Math.max(MIN_CROP, shape.h / z);
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  return clampRect({ x: cx - w / 2, y: cy - h / 2, w, h });
}

/** The zoom level a crop currently represents (inverse of zoomRect). */
export function zoomOf(rect: CropRect, ratio: number | null, frame: Size): number {
  const base = ratio ? initialCrop(frame, ratio) : { w: 1, h: 1 };
  return clamp(Math.min(base.w / rect.w, base.h / rect.h), 1, MAX_ZOOM);
}

/** Crop rectangle in frame pixels. */
export function cropPixels(rect: CropRect, frame: Size): { x: number; y: number; width: number; height: number } {
  return { x: rect.x * frame.width, y: rect.y * frame.height, width: rect.w * frame.width, height: rect.h * frame.height };
}

/** Output pixel size: never upscales, longest side at most `maxSide`. */
export function outputSize(crop: Size, maxSide: number): Size {
  const longest = Math.max(crop.width, crop.height);
  const scale = longest > maxSide ? maxSide / longest : 1;
  return { width: Math.max(1, Math.round(crop.width * scale)), height: Math.max(1, Math.round(crop.height * scale)) };
}

/** Avatar output: always square at exactly `side` px. */
export function avatarSize(side: number = OUTPUT_LIMITS.avatar): Size {
  return { width: side, height: side };
}

/** Keyboard nudge delta for an arrow key, or null when the key is not an arrow. */
export function nudgeFor(key: string, fast: boolean): { dx: number; dy: number } | null {
  const step = NUDGE_STEP * (fast ? NUDGE_FAST : 1);
  switch (key) {
    case "ArrowLeft": return { dx: -step, dy: 0 };
    case "ArrowRight": return { dx: step, dy: 0 };
    case "ArrowUp": return { dx: 0, dy: -step };
    case "ArrowDown": return { dx: 0, dy: step };
    default: return null;
  }
}

/** Distance between two touch points (pinch). */
export function pinchDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const OUTPUT_PREFERENCE = ["image/webp", "image/jpeg", "image/png"] as const;
export type OutputMime = (typeof OUTPUT_PREFERENCE)[number];

/**
 * The best re-encoding type the destination accepts. `accept` is an <input accept> string; an
 * empty or wildcard value accepts every type. Returns null when no raster type is accepted.
 */
export function pickOutputMime(accept: string | undefined): OutputMime | null {
  const parts = (accept ?? "").split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0 || parts.includes("image/*") || parts.includes("*/*")) return OUTPUT_PREFERENCE[0];
  const extensions: Record<OutputMime, string[]> = { "image/webp": [".webp"], "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"] };
  return OUTPUT_PREFERENCE.find((mime) => parts.includes(mime) || extensions[mime].some((ext) => parts.includes(ext))) ?? null;
}

/** Every re-encoding type the destination accepts, best first. */
export function acceptedMimes(accept: string | undefined): OutputMime[] {
  const parts = (accept ?? "").split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0 || parts.includes("image/*") || parts.includes("*/*")) return [...OUTPUT_PREFERENCE];
  return OUTPUT_PREFERENCE.filter((mime) => pickOutputMime(mime) === mime && parts.some((part) => pickOutputMime(part) === mime));
}

export function extensionFor(mime: OutputMime): string {
  return mime === "image/webp" ? "webp" : mime === "image/jpeg" ? "jpg" : "png";
}

/** `photo.heic` + webp → `photo.webp`. */
export function renameFor(name: string, mime: OutputMime): string {
  const stem = name.replace(/\.[^./\\]+$/, "") || "photo";
  return `${stem}.${extensionFor(mime)}`;
}

/** Raster images the editor can open (SVG and other types are passed through unchanged). */
export function isEditableImage(type: string): boolean {
  return /^image\/(png|jpeg|webp|gif|bmp|avif|heic|heif)$/i.test(type);
}

/** Up to two initials from a display name (letters only, locale-aware upper case). */
export function initialsOf(name: string, locale?: string): string {
  const words = name.trim().split(/[\s._@-]+/u).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1);
  return letters.map((word) => Array.from(word)[0] ?? "").join("").toLocaleUpperCase(locale);
}

/** Stable hue slot (1..count) for a name, so a person always gets the same colour. */
export function hueSlot(name: string, count: number): number {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return (hash % count) + 1;
}
