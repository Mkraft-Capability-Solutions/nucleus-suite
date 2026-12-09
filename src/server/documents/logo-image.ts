import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import sharp from "sharp";
import type { PdfImage } from "@/lib/documents/branded-pdf";
import { keyBelongsToTenant } from "@/server/storage/keys";
import type { FileStore } from "@/server/storage/types";

/** Raster width the logo is drawn from; ~3x the printed width keeps it sharp when printed. */
const RASTER_WIDTH = 720;
const cache = new Map<string, PdfImage>();

/** SVG or PNG bytes -> RGB + alpha samples, Flate-compressed for embedding in a PDF. */
export async function pdfImageFrom(bytes: Uint8Array): Promise<PdfImage | null> {
  try {
    const { data, info } = await sharp(Buffer.from(bytes), { density: 300 })
      .resize({ width: RASTER_WIDTH, withoutEnlargement: false, fit: "inside" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const pixels = info.width * info.height;
    const rgb = Buffer.alloc(pixels * 3);
    const alpha = Buffer.alloc(pixels);
    for (let index = 0; index < pixels; index += 1) {
      rgb[index * 3] = data[index * 4] as number;
      rgb[index * 3 + 1] = data[index * 4 + 1] as number;
      rgb[index * 3 + 2] = data[index * 4 + 2] as number;
      alpha[index] = data[index * 4 + 3] as number;
    }
    return { width: info.width, height: info.height, rgb: deflateSync(rgb), alpha: deflateSync(alpha) };
  } catch (error) {
    console.warn("[documents] logo could not be rendered", { reason: (error as Error).name });
    return null;
  }
}

/** Reads the logo from the bucket (tenant-prefixed key) or a same-origin `/images/...` path under public/. */
export async function loadLogoImage(store: FileStore | null, tenantId: string, source: { objectKey: string | null; publicPath: string | null }): Promise<PdfImage | null> {
  const id = `${tenantId}:${source.objectKey ?? source.publicPath ?? ""}`;
  const hit = cache.get(id);
  if (hit) return hit;
  let bytes: Uint8Array | null = null;
  if (source.objectKey && store && keyBelongsToTenant(source.objectKey, tenantId)) {
    const stream = await store.get(source.objectKey);
    if (stream) bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  } else if (source.publicPath && /^\/images\/[\w./-]+\.(png|svg|webp)$/i.test(source.publicPath) && !source.publicPath.includes("..")) {
    bytes = new Uint8Array(await fs.readFile(path.join(process.cwd(), "public", source.publicPath)));
  }
  if (!bytes) return null;
  const image = await pdfImageFrom(bytes);
  if (image) cache.set(id, image);
  return image;
}
