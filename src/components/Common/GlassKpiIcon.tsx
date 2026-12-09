"use client";

import { useId, type ReactNode } from "react";
import { resolveGlassKpi, type GlassKpiGlyph, type GlassKpiTone } from "./glass-kpi";
import styles from "./GlassKpiIcon.module.css";

/** Subject glyphs on a 24-unit grid, drawn inside the 48-unit icon at offset 12. */
const GLYPHS: Record<GlassKpiGlyph, ReactNode> = {
  people: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6" />
      <path d="M16 4.5a3.5 3.5 0 0 1 0 7" />
      <path d="M17.5 14.2c2.1.7 3.5 2.9 3.5 5.8" />
    </>
  ),
  joiner: (
    <>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3.5 20c0-3.6 2.9-6.2 6.5-6.2 1.6 0 3 .5 4.1 1.3" />
      <path d="M18.5 13v7M15 16.5h7" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  wallet: (
    <>
      <path d="M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7z" />
      <path d="M4 7l11-3v3M16 13.5h1.5" />
    </>
  ),
  document: (
    <>
      <path d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  hierarchy: (
    <>
      <rect x="9" y="3" width="6" height="5" rx="1.5" />
      <rect x="3" y="16" width="6" height="5" rx="1.5" />
      <rect x="15" y="16" width="6" height="5" rx="1.5" />
      <path d="M12 8v4M6 16v-4h12v4" />
    </>
  ),
  activity: <path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12L13 2z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  fallback: <path d="M5 20v-6M12 20V6M19 20v-9M3 20h18" />,
};

const TONE_CLASS: Record<GlassKpiTone, string | undefined> = {
  core: styles.core,
  positive: styles.positive,
  warning: styles.warning,
  structure: styles.structure,
  finance: styles.finance,
};

/**
 * Glass KPI icon: translucent plate, gradient subject glyph and an accent dot ringed with the card surface.
 * Decorative only (the card's label carries the meaning). Pass a stable metric key, or an explicit glyph/tone.
 */
export default function GlassKpiIcon({ metricKey, glyph, tone, className }: {
  metricKey: string;
  glyph?: GlassKpiGlyph;
  tone?: GlassKpiTone;
  className?: string;
}) {
  const resolved = resolveGlassKpi(metricKey);
  const g = glyph ?? resolved.glyph;
  const tn = tone ?? resolved.tone;
  const slug = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const plate = `gk-plate-${slug}`;
  const edge = `gk-edge-${slug}`;
  const ink = `gk-ink-${slug}`;
  return (
    <svg className={`${styles.icon} ${TONE_CLASS[tn] ?? ""} ${className ?? ""}`} viewBox="0 0 48 48" aria-hidden="true" focusable="false" data-glyph={g} data-tone={tn}>
      <defs>
        <linearGradient id={plate} gradientUnits="userSpaceOnUse" x1="4" y1="4" x2="44" y2="44">
          <stop offset="0" className={styles.plateStart} />
          <stop offset="1" className={styles.plateEnd} />
        </linearGradient>
        <linearGradient id={edge} gradientUnits="userSpaceOnUse" x1="4" y1="4" x2="44" y2="44">
          <stop offset="0" className={styles.stop1} />
          <stop offset="1" className={styles.stop3} />
        </linearGradient>
        <linearGradient id={ink} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="24" y2="24">
          <stop offset="0" className={styles.stop1} />
          <stop offset="0.55" className={styles.stop2} />
          <stop offset="1" className={styles.stop3} />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="40" height="40" rx="12" fill={`url(#${plate})`} />
      <rect x="4.6" y="4.6" width="38.8" height="38.8" rx="11.4" fill="none" stroke={`url(#${edge})`} strokeWidth="1.2" className={styles.edge} />
      <g transform="translate(12 12)" fill="none" stroke={`url(#${ink})`} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        {GLYPHS[g]}
      </g>
      <circle cx="40" cy="8" r="4.5" fill={`url(#${edge})`} className={styles.badge} strokeWidth="2.5" />
    </svg>
  );
}
