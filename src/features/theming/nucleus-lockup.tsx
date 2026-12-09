/**
 * The Nucleus brand lockup, used everywhere the product brand appears (public header and footer, log in, workspace,
 * platform console): the real "N" mark (public/images/logo-sqr.png) on the left, and the name with the tagline below
 * it on the right. The tagline is justified to exactly the name's width, so the lockup is never wider than the name
 * column. Hook-free: usable from server and client components. One font (the UI face) in every part.
 */
import type { ReactNode } from 'react';
import Image from 'next/image';
import styles from './nucleus-lockup.module.css';

/** Brand assets and names: product identity, never translated. */
export const NUCLEUS_MARK_SRC = '/images/logo-sqr.png';
const MARK_INTRINSIC_PX = 510;
export const PRODUCT_NAME = 'Nucleus';
export const PRODUCT_TAGLINE = 'People at the core';

export interface NucleusLockupProps {
  /** `md` for headers, `sm` for compact bars and footers. */
  readonly size?: 'sm' | 'md';
  /** Show only the mark (icon rails, tight spaces); the name stays available to assistive tech. */
  readonly markOnly?: boolean;
  /** Hide the tagline (very tight bars). */
  readonly noTagline?: boolean;
  /** Text to show instead of the product name (e.g. "Nucleus Suite"); still a brand, not copy. */
  readonly name?: string;
  readonly className?: string;
}

export function NucleusLockup({ size = 'md', markOnly = false, noTagline = false, name = PRODUCT_NAME, className }: NucleusLockupProps): ReactNode {
  return (
    <span className={[styles.lockup, styles[size], className].filter(Boolean).join(' ')}>
      <Image
        className={styles.mark}
        src={NUCLEUS_MARK_SRC}
        width={MARK_INTRINSIC_PX}
        height={MARK_INTRINSIC_PX}
        alt={markOnly ? name : ''}
        priority
      />
      {markOnly ? null : (
        <span className={styles.text}>
          <span className={styles.name}>{name}</span>
          {noTagline ? null : <span className={styles.tagline}>{PRODUCT_TAGLINE}</span>}
        </span>
      )}
    </span>
  );
}
