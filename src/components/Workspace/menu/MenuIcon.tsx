import type { CSSProperties } from "react";
import styles from "./Menu.module.css";

/**
 * A brand icon (public/brand-icons/<slug>.svg) drawn as a mask, so it takes the module's hue token in every theme
 * instead of a fixed colour. Decorative: the label next to it carries the meaning.
 */
export function MenuIcon({ slug, hue, size = "md" }: { slug: string; hue: number; size?: "sm" | "md" | "inline" }) {
  const style = { "--icon": `url(/brand-icons/${slug}.svg)`, "--tile-hue": `var(--hue-${hue})`, "--tile-wash": `var(--hue-${hue}-wash)` } as CSSProperties;
  return (
    <span className={`${styles.tile} ${size === "sm" ? styles.tileSm : ""} ${size === "inline" ? styles.tileInline : ""}`} style={style} aria-hidden="true">
      <span className={styles.glyph} />
    </span>
  );
}
