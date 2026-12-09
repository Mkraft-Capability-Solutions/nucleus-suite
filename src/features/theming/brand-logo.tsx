'use client';

/**
 * Tenant logo for the current mode (logoDark on dark backgrounds, falling back to logoLight), or the Nucleus mark
 * plus wordmark when the tenant has no logo. Rendered at a fixed token height with explicit intrinsic dimensions
 * (no layout shift); the alt text comes from the theming catalog.
 */
import type { ReactNode } from 'react';
import themingCatalog from '@/i18n/catalogs/theming';
import { useTranslations } from '@/i18n/use-translations';
import type { TenantBranding } from './tenant-branding';
import { NucleusLockup, PRODUCT_NAME } from './nucleus-lockup';
import { useTheme } from './use-theme';
import styles from './brand-logo.module.css';
import Image from 'next/image';


export interface BrandLogoProps {
  readonly branding?: Pick<TenantBranding, 'displayName' | 'logoLight' | 'logoDark'>;
}

export function BrandLogo({ branding }: BrandLogoProps): ReactNode {
  const t = useTranslations(themingCatalog);
  const { resolvedMode } = useTheme();
  const logo = resolvedMode === 'dark' ? (branding?.logoDark ?? branding?.logoLight) : branding?.logoLight;

  if (branding && logo) {
    return (
      <Image unoptimized
        className={styles.logo}
        src={logo.url}
        width={logo.widthPx}
        height={logo.heightPx}
        alt={t('logo.alt', { name: branding.displayName })}
        decoding="async"
      />
    );
  }

  return (
    <span role="img" aria-label={t('logo.alt', { name: PRODUCT_NAME })}>
      <NucleusLockup />
    </span>
  );
}
