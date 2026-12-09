'use client';

import { useTranslation } from '@/context/I18nContext';
import { flagEmoji, phoneCountry } from '@/lib/phone';
import styles from './FilledField.module.css';

/**
 * The country of a phone number, shown beside the field: flag and calling code, with the country's name for
 * assistive technology and on hover. Renders nothing until the number carries a recognisable country code.
 */
export default function PhoneFlag({ value }: { value: string | null | undefined }) {
  const { locale } = useTranslation();
  const country = phoneCountry(value);
  if (!country) return null;
  let name = country.region;
  try { name = new Intl.DisplayNames([locale || 'en'], { type: 'region' }).of(country.region) ?? country.region; } catch { name = country.region; }
  return (
    <span className={styles.phoneFlag} role="img" aria-label={name} title={name}>
      <span className={styles.phoneFlagGlyph} aria-hidden="true">{flagEmoji(country.region)}</span>
      <span aria-hidden="true">+{country.callingCode}</span>
    </span>
  );
}
