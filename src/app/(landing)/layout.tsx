import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DEFAULT_MODE_PREFERENCE, DEFAULT_THEME_ID } from '@nucleus/design-tokens';
import { ThemeProvider } from '@/features/theming/theme-provider';
import { MOTION_FLAG_SCRIPT } from '@/features/landing/motion/motion-flag';
import { THEME_INIT_SCRIPT } from '@/features/theming/theme-preference';
import { staticT } from '@/i18n/catalog';
import appCatalog from '@/i18n/catalogs/app';
import { DEFAULT_LOCALE, getLocale, localeFontProperties } from '@/i18n/locales';
import { uiFont } from '@/styles/fonts';
import { t as suiteT } from '@/lib/i18n';
import { PWA_COLORS, PWA_I18N_NAMESPACE, PWA_ICONS } from '@/lib/pwa/config';
import PwaRegistrar from '@/components/Pwa/PwaRegistrar';
import '@/styles/tokens.css';
import './globals.css';

const t = staticT(appCatalog);

export const metadata: Metadata = {
  title: t('meta.title'),
  description: t('meta.description'),
  manifest: '/manifest.webmanifest',
  applicationName: suiteT(PWA_I18N_NAMESPACE, 'manifestName'),
  icons: {
    icon: [
      { url: '/images/favicon_io/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/images/favicon_io/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [{ url: PWA_ICONS.apple180, sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: { capable: true, title: suiteT(PWA_I18N_NAMESPACE, 'manifestShortName'), statusBarStyle: 'default' },
  // Next emits mobile-web-app-capable; iOS before 16.4 only reads the apple- prefixed tag.
  other: { 'apple-mobile-web-app-capable': 'yes' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: PWA_COLORS.theme,
};

const locale = getLocale(DEFAULT_LOCALE);

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>): ReactNode {
  return (
    <html
      lang={locale.tag}
      dir={locale.dir}
      data-theme={DEFAULT_THEME_ID}
      data-mode={DEFAULT_MODE_PREFERENCE}
      className={uiFont.variable}
      style={localeFontProperties(locale.code)}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: MOTION_FLAG_SCRIPT }} />
      </head>
      <body>
        <ThemeProvider>{children}</ThemeProvider>
        <PwaRegistrar />
      </body>
    </html>
  );
}
