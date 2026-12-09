"use client";

import { useT } from "@/hooks/useT";
import type { KpiFigure as Model, KpiGlyph } from "./kpi-figure";
import styles from "./KpiFigure.module.css";
import own from './KpiFigure.module.css';

/** SVG geometry for the ring (viewBox units). */
const RING_RADIUS = 18;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const RING_OVER_RADIUS = 11;
const RING_OVER_CIRCUMFERENCE = 2 * Math.PI * RING_OVER_RADIUS;
const SEGMENT_CLASSES = [styles.s0, styles.s1, styles.s2, styles.s3];

const GLYPHS: Record<KpiGlyph, string> = {
  person: "M7 1.5a2.6 2.6 0 1 1 0 5.2 2.6 2.6 0 0 1 0-5.2ZM2.2 13c0-2.9 2.1-5 4.8-5s4.8 2.1 4.8 5Z",
  desk: "M1 4.5h12v2H1Zm1.2 2h1.6V13H2.2Zm8 0h1.6V13h-1.6ZM4.5 1.5h5v2.4h-5Z",
  dot: "M7 2.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z",
};

/**
 * The small infographic that fills a KPI card's empty area. The ring and icon run are decoration (aria-hidden):
 * the card's number stays the accessible value. The split legend shows real category counts as text.
 */
export default function KpiFigure({ figure, hue = 1, labelFor }: {
  figure: Model; hue?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8; labelFor?: (key: string) => string;
}) {
  const { t, locale } = useT();
  if (figure.kind === "none") return null;
  if (figure.kind === "ring") {
    return (
      <span className={styles.figure} data-hue={hue} aria-hidden="true">
        <svg className={styles.ring} viewBox="0 0 44 44" focusable="false">
          <circle className={styles.ringTrack} cx="22" cy="22" r={RING_RADIUS} />
          <circle className={styles.ringValue} cx="22" cy="22" r={RING_RADIUS}
            strokeDasharray={`${figure.fraction * RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`} />
          {figure.over ? (
            <>
              {/* Beyond the whole: an inner arc for the extra share and a "+" mark, so 117% never reads as an empty ring. */}
              <circle className={styles.ringOver} cx="22" cy="22" r={RING_OVER_RADIUS}
                strokeDasharray={`${figure.over * RING_OVER_CIRCUMFERENCE} ${RING_OVER_CIRCUMFERENCE}`} />
              <path className={styles.ringOverMark} d="M22 18.5v7M18.5 22h7" />
            </>
          ) : null}
        </svg>
      </span>
    );
  }
  if (figure.kind === "icons") {
    return (
      <span className={styles.figure} data-hue={hue} aria-hidden="true">
        <span className={styles.icons}>
          {Array.from({ length: figure.total }, (_, index) => (
            <svg key={index} className={styles.icon} viewBox="0 0 14 14" focusable="false" data-on={index < figure.filled}>
              <path d={GLYPHS[figure.glyph]} />
            </svg>
          ))}
          {figure.overflow && <svg className={styles.more} viewBox="0 0 14 14" focusable="false"><path d="M7 3v8M3 7h8" /></svg>}
        </span>
      </span>
    );
  }
  const format = new Intl.NumberFormat(locale);
  const name = (key: string | null) => (key === null ? t("common.other", "Other") : labelFor ? labelFor(key) : key);
  return (
    <span className={`${styles.figure} ${styles.split}`} data-hue={hue}>
      <span className={styles.bar} aria-hidden="true">
        {figure.segments.map((segment, index) => (
          <span key={segment.key ?? "other"} className={`${styles.seg} ${SEGMENT_CLASSES[index % SEGMENT_CLASSES.length]} ${own.dynInlineSize}`} style={{ '--ic-1': `${segment.fraction * 100}%` }} />
        ))}
      </span>
      <ul className={styles.legend}>
        {figure.segments.map((segment, index) => (
          <li key={segment.key ?? "other"} className={SEGMENT_CLASSES[index % SEGMENT_CLASSES.length]}>{name(segment.key)} <b>{format.format(segment.count)}</b></li>
        ))}
      </ul>
    </span>
  );
}
