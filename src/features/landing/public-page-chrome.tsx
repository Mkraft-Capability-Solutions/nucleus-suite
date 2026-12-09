/**
 * Shared chrome for every public (signed-out) page other than the landing page itself: the same site header and
 * footer as the landing page, with section links pointing back to "/". Server component.
 */
import type { ReactNode } from 'react';
import { landingText } from './i18n/landing-text';
import { LocaleProvider } from './i18n/locale-provider.jsx';
import { SiteFooter } from './sections/site-footer';
import { SiteHeader } from './sections/site-header';
import './styles/base.css';
import './styles/header.css';

const HOME = '/';

export function PublicPageChrome({ path, children }: { readonly path: string; readonly children: ReactNode }): ReactNode {
  const t = landingText();
  return (
    <LocaleProvider locale="en" path={path}>
      <div className="lp lp-public" id="top">
        <SiteHeader t={t} base={HOME} />
        <main id="main" tabIndex={-1}>
          {children}
        </main>
        <SiteFooter t={t} year={new Date().getFullYear()} base={HOME} />
      </div>
    </LocaleProvider>
  );
}
