"use client";

import { useId, useSyncExternalStore } from "react";
import styles from "./NucleusOrb.module.css";
import own from './NucleusOrb.module.css';

const REDUCED = "(prefers-reduced-motion: reduce)";
const subscribe = (notify: () => void) => {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
/** Seconds per orbit for each state (quark 0, 1, 2 differ slightly so they never line up). */
const SPEED: Record<string, number> = { idle: 7, wake: 5, connecting: 2.2, listening: 1.6, speaking: 2.6 };
const ORBIT = "M94,50 A44,16 0 1,1 6,50 A44,16 0 1,1 94,50";

export type OrbState = "idle" | "wake" | "connecting" | "listening" | "speaking";

/**
 * The animated Nucleus: a glowing core with three quarks on tilted orbits (SVG + CSS only, theme tokens,
 * transform/opacity animation). Orbit speed and glow follow the assistant: idle drifts slowly, "wake"
 * (listening for "Hey Nucleus") breathes, connecting spins up, listening spins fast, speaking pulses the core.
 */
export function NucleusOrb({ state = "idle", size = 72, level = 0 }: { state?: OrbState; size?: number; level?: number }) {
  const reduced = useSyncExternalStore(subscribe, () => window.matchMedia(REDUCED).matches, () => true);
  const pulse = state === "speaking" || state === "listening" ? 1 + Math.min(0.18, level * 0.6) : 1;
  const base = SPEED[state] ?? 7;
  const uid = useId().replace(/:/g, "");
  const coreId = `nucleus-core-${uid}`;
  const glowId = `nucleus-glow-${uid}`;
  return (
    <span className={`${styles.orb} ${styles[state]} ${size < 40 ? styles.compact : ""} ${own.dynWidthHeight}`} style={{ '--ic-1': `${size}px` }} aria-hidden="true">
      <svg viewBox="0 0 100 100" className={styles.svg}>
        <defs>
          <radialGradient id={coreId} cx="42%" cy="38%" r="62%">
            <stop offset="0%" stopColor="var(--on-signal, var(--card))" stopOpacity="0.95" />
            <stop offset="45%" stopColor="var(--signal)" />
            <stop offset="100%" stopColor="var(--info, var(--signal))" stopOpacity="0.85" />
          </radialGradient>
          <filter id={glowId} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3.2" result="blur" />
            <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
          </filter>
        </defs>
        <g className={styles.orbits}>
          {[0, 60, 120].map((tilt, index) => (
            <g key={tilt} transform={`rotate(${tilt} 50 50)`}>
              <ellipse cx="50" cy="50" rx="44" ry="16" className={styles.ring} />
              <circle r={size < 40 ? 7 : 4.2} cx={reduced ? 94 - index * 30 : 0} cy={reduced ? 50 : 0} className={`${styles.quark} ${styles[`c${index}`]}`} filter={`url(#${glowId})`}>
                {!reduced && <animateMotion dur={`${(base * [1, 1.25, 0.85][index]!).toFixed(2)}s`} repeatCount="indefinite" path={ORBIT} begin={`${-index * 0.7}s`} />}
              </circle>
            </g>
          ))}
        </g>
        <g className={`${styles.coreGroup ?? ''} ${own.coreGroupDynTransform}`} style={{ '--ic-1': `scale(${pulse})` }}>
          <circle cx="50" cy="50" r={size < 40 ? 20 : 17} fill={`url(#${coreId})`} filter={`url(#${glowId})`} className={styles.core} />
          <circle cx="45" cy="45" r="5" className={styles.highlight} />
        </g>
      </svg>
    </span>
  );
}

export default NucleusOrb;
