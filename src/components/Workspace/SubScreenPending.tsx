"use client";

import { useTranslation } from "@/context/I18nContext";
import { usePageTitle } from "@/lib/nav-page-title";
import styles from "./SubScreenPending.module.css";

/**
 * Honest state for a menu item whose own sub-screen has no implementation yet: the item opens its shared view, and the
 * view shows this instead of an unrelated default tab.
 */
export default function SubScreenPending() {
  const { t } = useTranslation();
  const label = usePageTitle("");
  return (
    <section className={styles.pending} role="status">
      <h2 className={styles.title}>{label || t("navigation.screenBeingBuilt", "This screen is being built")}</h2>
      <p className={styles.body}>{t("navigation.screenBeingBuiltBody", { label })}</p>
    </section>
  );
}
