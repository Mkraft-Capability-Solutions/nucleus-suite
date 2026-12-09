import appearanceCatalog from '@/config/appearance.json';

/**
 * Single source of truth for the installable web app (manifest, service worker, install prompt).
 * Colours come from the light Pulse appearance tokens; no colour literals live here.
 */
export const PWA_THEME_ID = 'pulse-light';

const pwaTheme = appearanceCatalog.themes.find(theme => theme.id === PWA_THEME_ID) ?? appearanceCatalog.themes[0];

/** Splash/background ground and browser chrome colour for the installed app. */
export const PWA_COLORS = {
  background: pwaTheme.tokens['--bg'],
  theme: pwaTheme.tokens['--bg'],
  iconGround: pwaTheme.tokens['--card'],
} as const;

export const PWA_START_URL = '/workspace';
export const PWA_SCOPE = '/';
export const PWA_SERVICE_WORKER_PATH = '/sw.js';
export const PWA_OFFLINE_PATH = '/offline.html';
/** Bump when the precache list or worker logic changes; old caches are deleted on activate. */
export const PWA_CACHE_VERSION = 'v1';
export const PWA_CACHE_PREFIX = 'nucleus-shell-';
export const PWA_DISMISS_STORAGE_KEY = 'nucleus_pwa_install_dismissed_v1';
export const PWA_I18N_NAMESPACE = 'components.Pwa';

export const PWA_ICONS = {
  any192: '/icons/icon-192.png',
  any512: '/icons/icon-512.png',
  maskable512: '/icons/icon-maskable-512.png',
  apple180: '/icons/apple-touch-icon.png',
} as const;

/** Shortcut targets are real workspace routes (see AppWorkspace tab-to-path map and app routes). */
export const PWA_SHORTCUTS = [
  { key: 'shortcutDashboard', url: '/workspace' },
  { key: 'shortcutLeave', url: '/leave' },
  { key: 'shortcutAssistant', url: '/nucleus-ai' },
] as const;

/**
 * Public, tenant-neutral static assets only. Never authenticated HTML, never /api.
 * The offline page carries no user or tenant data.
 */
export const PWA_PRECACHE_URLS: readonly string[] = [
  PWA_OFFLINE_PATH,
  PWA_ICONS.any192,
  PWA_ICONS.any512,
  PWA_ICONS.apple180,
];

/** Path prefixes the worker must never answer from or write to its cache. */
export const PWA_NEVER_CACHE_PREFIXES: readonly string[] = ['/api/', '/_next/data/', '/_next/image'];

/** Light and dark grounds for the self-contained offline document (follows the OS colour scheme). */
export const PWA_OFFLINE_THEME_IDS = { light: PWA_THEME_ID, dark: 'pulse' } as const;
/** Appearance tokens the offline document uses; all values are read from the appearance catalog. */
export const PWA_OFFLINE_TOKENS = ['--bg', '--card', '--text', '--text-2', '--line', '--signal', '--on-signal'] as const;
/** Structural layout constants for the offline document (mirrors --r-card / --r-control in src/app/(suite)/tokens.css). */
export const PWA_OFFLINE_LAYOUT = { cardRadius: '14px', controlRadius: '8px', maxWidth: '28rem', gap: '1rem', control: '2.75rem' } as const;
/** Cookie the suite writes for the chosen interface language (see services/localization). */
export const PWA_LOCALE_COOKIE = 'nucleus_locale';
/** Delay before offering install so it never competes with first paint or sign-in. */
export const PWA_PROMPT_DELAY_MS = 4000;
