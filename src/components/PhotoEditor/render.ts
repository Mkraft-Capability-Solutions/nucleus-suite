/**
 * Canvas drawing and encoding (browser only). Everything runs on the device: the image never
 * leaves it until the caller's existing save flow uploads the edited file. Re-encoding through a
 * canvas drops EXIF/GPS and any other metadata.
 */
import { avatarSize, coverScale, cropPixels, hueSlot, initialsOf, orientedSize, outputSize, OUTPUT_LIMITS, renameFor, type CropRect, type OutputKind, type OutputMime, type Size } from "./crop-math";
import { applyAdjustments, DOWNSCALE_STEP, QUALITY_STEPS, type Adjustments } from "./filters";

export type Transform = { turns: number; straighten: number; flipX: boolean; flipY: boolean };
export const NEUTRAL_TRANSFORM: Transform = { turns: 0, straighten: 0, flipX: false, flipY: false };

/** Number of `--hue-N` tokens defined in every theme. */
export const HUE_TOKEN_COUNT = 8;
/** Initials glyph height and optical baseline offset, as fractions of the avatar side. */
const INITIALS_SCALE = 0.4;
const INITIALS_BASELINE = 0.02;
const INITIALS_WEIGHT = 600;

export function naturalSize(image: HTMLImageElement): Size {
  return { width: image.naturalWidth, height: image.naturalHeight };
}

/** Draws the whole transformed frame (oriented size) with its top-left at the context origin. */
export function drawFrame(ctx: CanvasRenderingContext2D, image: HTMLImageElement, transform: Transform): void {
  const natural = naturalSize(image);
  const frame = orientedSize(natural, transform.turns);
  ctx.save();
  ctx.translate(frame.width / 2, frame.height / 2);
  ctx.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
  ctx.rotate(((transform.turns * 90 + transform.straighten) * Math.PI) / 180);
  const s = coverScale(frame, transform.straighten);
  ctx.scale(s, s);
  ctx.drawImage(image, -natural.width / 2, -natural.height / 2, natural.width, natural.height);
  ctx.restore();
}

/** Renders the preview canvas at its CSS size times device pixel ratio. */
export function renderPreview(canvas: HTMLCanvasElement, image: HTMLImageElement, transform: Transform, display: Size): void {
  const frame = orientedSize(naturalSize(image), transform.turns);
  const ratio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(display.width * ratio));
  canvas.height = Math.max(1, Math.round(display.height * ratio));
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(canvas.width / frame.width, canvas.height / frame.height);
  drawFrame(ctx, image, transform);
  ctx.restore();
}

function toBlob(canvas: HTMLCanvasElement, mime: OutputMime, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, mime, quality));
}

/** Encodes a canvas, lowering quality and then size until it fits `maxBytes`. Falls back when the browser cannot write the type. */
async function encode(source: HTMLCanvasElement, mimes: readonly OutputMime[], maxBytes: number | undefined): Promise<{ blob: Blob; mime: OutputMime } | null> {
  for (const mime of mimes) {
    let canvas = source;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const qualities = mime === "image/png" ? [1] : QUALITY_STEPS;
      for (const quality of qualities) {
        const blob = await toBlob(canvas, mime, quality);
        if (!blob || blob.type !== mime) break; // unsupported encoder: try the next type
        if (!maxBytes || blob.size <= maxBytes) return { blob, mime };
      }
      const next = document.createElement("canvas");
      next.width = Math.max(1, Math.round(canvas.width * DOWNSCALE_STEP));
      next.height = Math.max(1, Math.round(canvas.height * DOWNSCALE_STEP));
      next.getContext("2d")?.drawImage(canvas, 0, 0, next.width, next.height);
      canvas = next;
    }
  }
  return null;
}

/** Fallback order: the preferred type first, then the others the destination also accepts. */
export function encodeOrder(preferred: OutputMime, accepted: readonly OutputMime[]): OutputMime[] {
  return [preferred, ...accepted.filter((mime) => mime !== preferred)];
}

export type ExportOptions = { kind: OutputKind; mimes: readonly OutputMime[]; maxBytes?: number; name: string; background: string };

/** Crops, transforms, adjusts and re-encodes. Returns null when no accepted type fits the limit. */
export async function exportImage(image: HTMLImageElement, transform: Transform, crop: CropRect, adjustments: Adjustments, options: ExportOptions): Promise<File | null> {
  const frame = orientedSize(naturalSize(image), transform.turns);
  const px = cropPixels(crop, frame);
  const size = options.kind === "avatar" ? avatarSize() : outputSize({ width: px.width, height: px.height }, OUTPUT_LIMITS.photo);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  // Opaque background so transparent PNG areas do not turn black in JPEG.
  if (options.mimes[0] !== "image/png") { ctx.fillStyle = options.background; ctx.fillRect(0, 0, size.width, size.height); }
  ctx.save();
  ctx.scale(size.width / px.width, size.height / px.height);
  ctx.translate(-px.x, -px.y);
  drawFrame(ctx, image, transform);
  ctx.restore();
  const pixels = ctx.getImageData(0, 0, size.width, size.height);
  applyAdjustments(pixels.data, adjustments);
  ctx.putImageData(pixels, 0, 0);
  const encoded = await encode(canvas, options.mimes, options.maxBytes);
  if (!encoded) return null;
  return new File([encoded.blob], renameFor(options.name, encoded.mime), { type: encoded.mime, lastModified: Date.now() });
}

/** Reads a CSS custom property from the given element (tokens only, never literals). */
export function tokenValue(element: Element, token: string): string {
  return getComputedStyle(element).getPropertyValue(token).trim();
}

/** A square initials avatar on a stable token hue; text uses the on-accent token. */
export async function initialsAvatar(name: string, locale: string, scope: Element, options: Omit<ExportOptions, "kind" | "background">): Promise<File | null> {
  const size = avatarSize();
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = tokenValue(scope, `--hue-${hueSlot(name, HUE_TOKEN_COUNT)}`) || tokenValue(scope, "--hr-accent");
  ctx.fillRect(0, 0, size.width, size.height);
  ctx.fillStyle = tokenValue(scope, "--hr-on-accent");
  const family = tokenValue(scope, "--hr-font") || getComputedStyle(scope).fontFamily;
  ctx.font = `${INITIALS_WEIGHT} ${Math.round(size.width * INITIALS_SCALE)}px ${family}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initialsOf(name, locale), size.width / 2, size.height / 2 + size.height * INITIALS_BASELINE);
  const encoded = await encode(canvas, options.mimes, options.maxBytes);
  if (!encoded) return null;
  return new File([encoded.blob], renameFor(options.name, encoded.mime), { type: encoded.mime, lastModified: Date.now() });
}

/** Loads a local file into an image element through an object URL (revoked by the caller). */
export function loadImage(file: Blob): Promise<{ image: HTMLImageElement; url: string }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ image, url });
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image-unreadable")); };
    image.src = url;
  });
}
