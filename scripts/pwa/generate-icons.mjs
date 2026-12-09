// Generates installable-app icons from the brand logo with sharp (bundled with Next.js).
// Ground colour is read from the light Pulse appearance tokens; run: node scripts/pwa/generate-icons.mjs
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const source = path.join(root, 'public/images/logo-sqr.png');
const outDir = path.join(root, 'public/icons');
const catalog = JSON.parse(await readFile(path.join(root, 'src/config/appearance.json'), 'utf8'));
const theme = catalog.themes.find(entry => entry.id === 'pulse-light') ?? catalog.themes[0];
const ground = theme.tokens['--card'];

/** size: canvas px; scale: share of the canvas the logo fills; opaque: flatten onto the ground colour. */
const targets = [
  { file: 'icon-192.png', size: 192, scale: 1, opaque: false },
  { file: 'icon-512.png', size: 512, scale: 1, opaque: false },
  // Maskable: keep the logo inside the 80% safe zone on a full-bleed ground.
  { file: 'icon-maskable-512.png', size: 512, scale: 0.7, opaque: true },
  // iOS ignores transparency (renders black), so the touch icon is opaque with a small margin.
  { file: 'apple-touch-icon.png', size: 180, scale: 0.86, opaque: true },
];

await mkdir(outDir, { recursive: true });
for (const target of targets) {
  const inner = Math.round(target.size * target.scale);
  const logo = await sharp(source).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const canvas = sharp({
    create: { width: target.size, height: target.size, channels: 4, background: target.opaque ? ground : { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: logo, gravity: 'center' }]);
  await (target.opaque ? canvas.flatten({ background: ground }) : canvas).png({ compressionLevel: 9 }).toFile(path.join(outDir, target.file));
  process.stdout.write(`${target.file} ${target.size}x${target.size}\n`);
}
