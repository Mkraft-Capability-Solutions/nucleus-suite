import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { buildServiceWorkerSource } from './service-worker-source';
import { buildOfflineDocument } from './offline-document';
import { PWA_OFFLINE_PATH } from './config';

type Listener = (event: { request?: unknown; respondWith?: (r: unknown) => void; waitUntil?: (p: unknown) => void }) => void;

function loadWorker() {
  const listeners: Record<string, Listener> = {};
  const self = { location: { origin: 'https://app.test' }, addEventListener: (name: string, fn: Listener) => { listeners[name] = fn; } };
  runInNewContext(buildServiceWorkerSource(), { self, URL, caches: { match: () => Promise.resolve(undefined) }, fetch: () => Promise.reject(new Error('offline')), Request, Response });
  return listeners;
}

function respondsTo(listeners: Record<string, Listener>, url: string, mode = 'cors', method = 'GET'): boolean {
  let handled = false;
  listeners.fetch({ request: { url, mode, method }, respondWith: (response: unknown) => { handled = true; void Promise.resolve(response).catch(() => undefined); } });
  return handled;
}

describe('service worker', () => {
  const listeners = loadWorker();
  it('registers lifecycle and fetch handlers', () => {
    expect(Object.keys(listeners).sort()).toEqual(['activate', 'fetch', 'install']);
  });
  it('never intercepts API requests, even navigations', () => {
    expect(respondsTo(listeners, 'https://app.test/api/v1/people')).toBe(false);
    expect(respondsTo(listeners, 'https://app.test/api/v1/people', 'navigate')).toBe(false);
  });
  it('ignores writes and cross-origin requests', () => {
    expect(respondsTo(listeners, 'https://app.test/workspace', 'navigate', 'POST')).toBe(false);
    expect(respondsTo(listeners, 'https://other.test/x.png')).toBe(false);
  });
  it('handles navigations (network-first) and precached shell assets only', () => {
    expect(respondsTo(listeners, 'https://app.test/workspace', 'navigate')).toBe(true);
    expect(respondsTo(listeners, `https://app.test${PWA_OFFLINE_PATH}`)).toBe(true);
    expect(respondsTo(listeners, 'https://app.test/_next/static/chunk.js')).toBe(false);
  });
  it('never writes navigation responses into the cache', () => {
    expect(buildServiceWorkerSource()).not.toMatch(/cache\.put/);
  });
});

describe('offline document', () => {
  const html = buildOfflineDocument();
  it('is self-contained with a retry action', () => {
    expect(html).not.toMatch(/<link|<script src/);
    expect(html).toContain('id="retry"');
  });
  it('embeds every locale copy without breaking out of the script', () => {
    const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
    expect(script).not.toContain('</');
    for (const code of ['en', 'hi', 'mr', 'ta', 'te', 'bn', 'es', 'fr', 'de', 'ja', 'ar']) expect(script).toContain(`"${code}":`);
  });
});
