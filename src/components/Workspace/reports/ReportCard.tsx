"use client";

import { ExternalLink, Play, Star } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import type { ReportDomain } from "@/lib/reports/types";
import { DOMAIN_HUE, DOMAIN_ICON } from "./model";
import type { CatalogItem } from "./reportsApi";
import styles from "./ReportsView.module.css";

const HUE_CLASS: Readonly<Record<number, string>> = { 1: styles.hue1, 2: styles.hue2, 3: styles.hue3, 4: styles.hue4, 5: styles.hue5, 6: styles.hue6, 7: styles.hue7, 8: styles.hue8 };

export function DomainChip({ domain }: { domain: ReportDomain }) {
  const Icon = DOMAIN_ICON[domain];
  return <span className={`${styles.chip} ${HUE_CLASS[DOMAIN_HUE[domain]] ?? ""}`} aria-hidden="true"><Icon size={20} /></span>;
}

type Props = {
  entry: CatalogItem;
  favourite: boolean;
  onOpen: (entry: CatalogItem) => void;
  onToggleFavourite: (entry: CatalogItem) => void;
  onOpenInsights?: (navId: string) => void;
};

/** One catalogue entry: area chip, title, description, favourite star, Open and (when one exists) its Insights dashboard. */
export default function ReportCard({ entry, favourite, onOpen, onToggleFavourite, onOpenInsights }: Props) {
  const { t } = useTranslation();
  const title = t(entry.titleKey);
  const pending = entry.status === "pending";
  const insightsNav = entry.insights?.sub ?? null;
  return (
    <article className={`${styles.card} ${styles.fill}`} aria-label={title}>
      <div className={styles.cardTop}>
        <DomainChip domain={entry.domain} />
        <div className={styles.cardText}>
          <h3 className={styles.cardTitle}>{title}</h3>
          <p className={styles.cardDesc}>{t(entry.descriptionKey)}</p>
          <div className={styles.cardMeta}>
            <span className={`${styles.badge} ${styles.toneNeutral}`}>{t(`reports.domains.${entry.domain}`)}</span>
            {pending ? <span className={`${styles.badge} ${styles.tonePending}`}>{t("reports.hub.coming_soon")}</span> : null}
          </div>
        </div>
        <button type="button" className={`${styles.starBtn} ${favourite ? styles.starOn : ""}`} aria-pressed={favourite}
          aria-label={t(favourite ? "reports.hub.favourite_remove" : "reports.hub.favourite_add")} title={t(favourite ? "reports.hub.favourite_remove" : "reports.hub.favourite_add")}
          onClick={() => onToggleFavourite(entry)}>
          <Star size={18} aria-hidden="true" fill={favourite ? "currentColor" : "none"} />
        </button>
      </div>
      <div className={styles.cardActions}>
        <button type="button" className={`${styles.btnPrimary} ${styles.small}`} onClick={() => onOpen(entry)}>
          <Play size={14} aria-hidden="true" />{t("reports.hub.open")}
        </button>
        {insightsNav && onOpenInsights ? (
          <button type="button" className={styles.linkBtn} onClick={() => onOpenInsights(insightsNav)}>
            <ExternalLink size={14} aria-hidden="true" />{t("reports.hub.insights")}
          </button>
        ) : null}
      </div>
    </article>
  );
}
