import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { LogInScreen } from '@/features/auth/log-in-screen';
import { PublicPageChrome } from '@/features/landing/public-page-chrome';
import { landingText } from '@/features/landing/i18n/landing-text';
import { HeroStage, REVIEWS_CLOSED } from '@/features/landing/sections/hero';
import '@/features/landing/styles/hero.css';
import { displayFont } from '@/styles/fonts';
import { staticT } from '@/i18n/catalog';
import authCatalog from '@/i18n/catalogs/auth';

const t = staticT(authCatalog);

export const metadata: Metadata = {
  title: t('meta.title'),
};

export default function LogInPage(): ReactNode {
  const lt = landingText();
  // The landing hero's own scene (orbits, module nodes, labels, status cards), so the two screens read as one product.
  // HeroMotion needs a copy and a background element; on this page the copy is the form beside the scene, so the copy
  // slot stays empty.
  const heroScene = (
    <div className="lp-hero-pin" data-hero-pin="">
      <div className="lp-hero-bg" data-hero-bg="" aria-hidden="true" />
      <div data-hero-copy="" hidden />
      <div className="lp-wrap lp-grid lp-hero-grid">
        <HeroStage t={lt} linked={false} />
      </div>
    </div>
  );
  return (
    <div className={displayFont.variable} data-font-scope="">
      <PublicPageChrome path="/login">
        <LogInScreen heroScene={heroScene} heroPercent={REVIEWS_CLOSED} />
      </PublicPageChrome>
    </div>
  );
}
