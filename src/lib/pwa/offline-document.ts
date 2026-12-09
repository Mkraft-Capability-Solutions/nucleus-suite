import appearanceCatalog from '@/config/appearance.json';
import { getMessagesForLocale } from '@/lib/i18n';
import { defaultLocale, supportedLanguages } from '@/locales';
import {
  PWA_I18N_NAMESPACE,
  PWA_ICONS,
  PWA_LOCALE_COOKIE,
  PWA_OFFLINE_LAYOUT,
  PWA_OFFLINE_THEME_IDS,
  PWA_OFFLINE_TOKENS,
} from './config';

const OFFLINE_KEYS = ['manifestName', 'offlineTitle', 'offlineBody', 'retry'] as const;
type OfflineCopy = Record<(typeof OFFLINE_KEYS)[number], string>;

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
}

/** JSON safe to embed inside an inline <script>. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, ch => `\\u${ch.charCodeAt(0).toString(16)}`);
}

function copyFor(code: string): OfflineCopy {
  const messages = getMessagesForLocale(code as typeof defaultLocale) as Record<string, Record<string, string> | undefined>;
  const english = getMessagesForLocale(defaultLocale) as Record<string, Record<string, string> | undefined>;
  const scoped = messages?.[PWA_I18N_NAMESPACE] ?? {};
  const fallback = english?.[PWA_I18N_NAMESPACE] ?? {};
  return Object.fromEntries(OFFLINE_KEYS.map(key => [key, scoped[key] ?? fallback[key] ?? ''])) as OfflineCopy;
}

function tokenBlock(themeId: string): string {
  const theme = appearanceCatalog.themes.find(entry => entry.id === themeId) ?? appearanceCatalog.themes[0];
  const tokens = theme.tokens as Record<string, string>;
  return PWA_OFFLINE_TOKENS.map(token => `${token}:${tokens[token]};`).join('');
}

/**
 * Self-contained offline fallback (no external CSS/JS), localized client-side from the locale cookie
 * or browser language. Contains no user or tenant data, so it is safe to precache.
 */
export function buildOfflineDocument(): string {
  const catalog = Object.fromEntries(supportedLanguages.map(lang => [lang.code, { dir: lang.dir, copy: copyFor(lang.code) }]));
  const base = catalog[defaultLocale].copy;
  const layout = PWA_OFFLINE_LAYOUT;
  const css = [
    `:root{${tokenBlock(PWA_OFFLINE_THEME_IDS.light)}color-scheme:light}`,
    `@media (prefers-color-scheme:dark){:root{${tokenBlock(PWA_OFFLINE_THEME_IDS.dark)}color-scheme:dark}}`,
    '*{box-sizing:border-box}',
    `html,body{margin:0;min-height:100%;background:var(--bg);color:var(--text);font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif}`,
    `body{display:grid;place-items:center;min-height:100dvh;padding:max(${layout.gap},env(safe-area-inset-top)) max(${layout.gap},env(safe-area-inset-right)) max(${layout.gap},env(safe-area-inset-bottom)) max(${layout.gap},env(safe-area-inset-left))}`,
    `main{width:100%;max-width:${layout.maxWidth};background:var(--card);border:1px solid var(--line);border-radius:${layout.cardRadius};padding:calc(${layout.gap}*2);display:grid;gap:${layout.gap};text-align:center;justify-items:center}`,
    'img{width:4rem;height:4rem}',
    'h1{margin:0;font-size:1.375rem;font-weight:600}',
    'p{margin:0;color:var(--text-2);font-size:1rem;line-height:1.5}',
    `button{min-height:${layout.control};padding-inline:calc(${layout.gap}*1.5);border:0;border-radius:${layout.controlRadius};background:var(--signal);color:var(--on-signal);font:inherit;font-weight:600;cursor:pointer}`,
    'button:focus-visible{outline:2px solid var(--signal);outline-offset:3px}',
  ].join('');
  const script = `(function(){var c=${scriptJson(catalog)};var k=${scriptJson(PWA_LOCALE_COOKIE)};var m=document.cookie.match(new RegExp('(?:^|; )'+k+'=([^;]*)'));var cands=[m&&decodeURIComponent(m[1])].concat(navigator.languages||[navigator.language]);var e=null;for(var i=0;i<cands.length&&!e;i++){var v=(cands[i]||'').toLowerCase().split('-')[0];if(c[v])e={code:v,entry:c[v]};}if(e){var d=document.documentElement;d.lang=e.code;d.dir=e.entry.dir;document.title=e.entry.copy.offlineTitle+' · '+e.entry.copy.manifestName;document.querySelectorAll('[data-k]').forEach(function(n){n.textContent=e.entry.copy[n.getAttribute('data-k')];});}document.getElementById('retry').addEventListener('click',function(){location.reload();});window.addEventListener('online',function(){location.reload();});})();`;
  return `<!doctype html><html lang="${defaultLocale}" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>${escapeHtml(`${base.offlineTitle} · ${base.manifestName}`)}</title><style>${css}</style></head><body><main role="alert" aria-live="polite"><img src="${PWA_ICONS.any192}" alt="" width="64" height="64"><h1 data-k="offlineTitle">${escapeHtml(base.offlineTitle)}</h1><p data-k="offlineBody">${escapeHtml(base.offlineBody)}</p><button id="retry" type="button" data-k="retry">${escapeHtml(base.retry)}</button></main><script>${script}</script></body></html>`;
}
