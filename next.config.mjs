import { networkInterfaces } from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const developmentScriptPolicy = process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'";
const contentSecurityPolicy = [
  "default-src 'self'",
  // 'wasm-unsafe-eval' allows compiling WebAssembly only (the on-device OCR served from /ocr, see
  // scripts/ocr/copy-ocr-assets.mjs); JavaScript eval stays blocked in production.
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${developmentScriptPolicy}`,
  // Workers (pdf.js, OCR, the PWA service worker) are same-origin script files, never blob: or data: URLs.
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://ui-avatars.com",
  "font-src 'self' data:",
  "connect-src 'self' https: wss://generativelanguage.googleapis.com",
  // 'self': the document library shows a stored PDF or image in a frame on the same site.
  "frame-src 'self' https://www.youtube-nocookie.com https://www.youtube.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // Only when the app is really served over HTTPS (BETTER_AUTH_URL is https://…). Over plain HTTP, such as
  // http://<lan-ip>:9000 in dev or a local production build, this directive makes the browser request every
  // stylesheet, script and API call over HTTPS, which the server cannot answer. The page then renders unstyled and
  // /api/workspace-data fails after its retries ("Workspace data could not be loaded"). Browsers exempt localhost.
  ...((process.env.BETTER_AUTH_URL ?? '').startsWith('https://') ? ["upgrade-insecure-requests"] : []),
].join('; ');

/** @type {import('next').NextConfig} */
// Dev only: Next 16 blocks dev assets (CSS, JS, HMR) for hosts other than localhost. Allow this machine's own LAN
// addresses (so http://<lan-ip>:9000 renders styled) plus any extra hosts in DEV_ALLOWED_ORIGINS (comma-separated).
const lanHosts = Object.values(networkInterfaces())
  .flat()
  .filter((net) => net && net.family === 'IPv4' && !net.internal)
  .map((net) => net.address);
const extraDevHosts = (process.env.DEV_ALLOWED_ORIGINS ?? '').split(',').map((host) => host.trim()).filter(Boolean);

const nextConfig = {
  allowedDevOrigins: [...lanHosts, ...extraDevHosts],
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  distDir: process.env.NUCLEUS_ISOLATED_BUILD === 'true' ? 'build' : '.next',
  turbopack: {},
  experimental: { globalNotFound: true },
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'Content-Security-Policy', value: contentSecurityPolicy },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=(), payment=()' },
      ],
    }, {
      // A stored document may be framed by this site's own pages (the document viewer), nowhere else.
      // Only checked file types are served (PDF, images without SVG, plain text); others download.
      source: '/api/v1/documents/library/:id/file',
      headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      ],
    }];
  },
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'ui-avatars.com',
      },
    ],
  },
  reactCompiler: true,
  webpack: (config, { dev, isServer }) => {
    if (!dev && !isServer) {
      try {
        const WebpackObfuscator = require('webpack-obfuscator');
        config.plugins.push(
          new WebpackObfuscator(
            {
              compact: true,
              simplify: true,
              controlFlowFlattening: false,
              deadCodeInjection: false,
              stringArray: true,
              stringArrayThreshold: 0.5,
              rotateStringArray: true,
            },
            ['**/node_modules/**', '**/vendor/**']
          )
        );
      } catch (err) {
        console.warn('Webpack obfuscator load skipped:', err?.message || err);
      }
    }
    return config;
  },
};

export default nextConfig;
