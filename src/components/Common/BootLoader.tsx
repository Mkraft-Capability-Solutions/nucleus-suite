"use client";

/**
 * Full-screen boot loader shown while the workspace code, the session or the first data is loading (and on a page
 * refresh), so the screen is never blank: the Nucleus mark with an orbiting ring and a status line underneath.
 * Decorative motion only; the status text is announced politely. Reduced motion: a static mark.
 */
import Image from "next/image";
import { NUCLEUS_MARK_SRC } from "@/features/theming/nucleus-lockup";
import { useTranslation } from "@/context/I18nContext";
import styles from "./BootLoader.module.css";

const MARK_INTRINSIC_PX = 510;

export default function BootLoader({ label }: { label?: string }) {
  const { t } = useTranslation();
  const text = label ?? t("components.WorkspaceDataBoundary.text_e177bbb93e", "Loading your workspace…");
  return (
    <main className={styles.screen} aria-busy="true">
      <div className={styles.stage} aria-hidden="true">
        <span className={styles.orbit} />
        <span className={styles.orbitInner} />
        <Image className={styles.mark} src={NUCLEUS_MARK_SRC} width={MARK_INTRINSIC_PX} height={MARK_INTRINSIC_PX} alt="" priority />
      </div>
      <p className={styles.label} role="status" aria-live="polite">{text}</p>
      <span className={styles.bar} aria-hidden="true"><i /></span>
    </main>
  );
}
