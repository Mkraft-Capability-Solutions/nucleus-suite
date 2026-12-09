import type { MetadataRoute } from 'next';
import { t } from '@/lib/i18n';
import {
  PWA_COLORS,
  PWA_I18N_NAMESPACE,
  PWA_ICONS,
  PWA_SCOPE,
  PWA_SHORTCUTS,
  PWA_START_URL,
} from '@/lib/pwa/config';

const label = (key: string) => t(PWA_I18N_NAMESPACE, key);

/** Web app manifest served at /manifest.webmanifest (installable on Android/Chromium and iOS). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: PWA_START_URL,
    name: label('manifestName'),
    short_name: label('manifestShortName'),
    description: label('manifestDescription'),
    start_url: PWA_START_URL,
    scope: PWA_SCOPE,
    display: 'standalone',
    display_override: ['window-controls-overlay', 'standalone', 'minimal-ui'],
    orientation: 'any',
    background_color: PWA_COLORS.background,
    theme_color: PWA_COLORS.theme,
    categories: ['business', 'productivity'],
    icons: [
      { src: PWA_ICONS.any192, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: PWA_ICONS.any512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: PWA_ICONS.maskable512, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: PWA_SHORTCUTS.map(shortcut => ({
      name: label(shortcut.key),
      url: shortcut.url,
      icons: [{ src: PWA_ICONS.any192, sizes: '192x192', type: 'image/png' }],
    })),
  };
}
