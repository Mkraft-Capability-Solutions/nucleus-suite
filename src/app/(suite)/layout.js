import './tokens.css';
import './globals.css';
import { Inter } from 'next/font/google';
import {t} from '@/lib/i18n';
import {loadInterfaceMessages} from '@/services/localization';
import { appearanceBootstrap, appearances } from '@/lib/appearance';
import { PWA_COLORS, PWA_I18N_NAMESPACE, PWA_ICONS } from '@/lib/pwa/config';
import PwaRegistrar from '@/components/Pwa/PwaRegistrar';
import PwaInstallPrompt from '@/components/Pwa/PwaInstallPrompt';

export const metadata = {
  title: t('metadata','title'),
  icons: {
    icon: [
      { url: '/images/favicon_io/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/images/favicon_io/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [{ url: PWA_ICONS.apple180, sizes: '180x180', type: 'image/png' }],
  },
  manifest: '/manifest.webmanifest',
  applicationName: t(PWA_I18N_NAMESPACE, 'manifestName'),
  appleWebApp: { capable: true, title: t(PWA_I18N_NAMESPACE, 'manifestShortName'), statusBarStyle: 'default' },
  // Next emits mobile-web-app-capable; iOS before 16.4 only reads the apple- prefixed tag.
  other: { 'apple-mobile-web-app-capable': 'yes' },
  formatDetection: { telephone: false },
  description: t('metadata','description'),
};

/** viewport-fit=cover lets the installed app draw under the notch; components pad with env(safe-area-inset-*). */
export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: PWA_COLORS.theme,
};

import { Providers } from '@/components/Providers';
import { supportedLanguages } from '@/locales';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });

export default async function RootLayout({ children }) {
  const {locale,messages}=await loadInterfaceMessages();
  return (
    <html lang={locale} dir={supportedLanguages.find((l) => l.code === locale)?.dir ?? 'ltr'} className={inter.variable} data-theme={appearances[0].mode} data-appearance={appearances[0].id} style={appearances[0].tokens} suppressHydrationWarning>
      <head><script id="nucleus-appearance" dangerouslySetInnerHTML={{ __html: appearanceBootstrap }} /></head>
      <body suppressHydrationWarning={true}>
        <Providers locale={locale} messages={messages}>{children}<PwaInstallPrompt /></Providers>
        <PwaRegistrar />
      </body>
    </html>
  );
}
