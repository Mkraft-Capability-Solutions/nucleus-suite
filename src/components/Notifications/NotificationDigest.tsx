"use client";

import { useId, useState } from "react";
import Spark from "@mui/icons-material/AutoAwesomeOutlined";
import { DIGEST_WINDOW_DAYS, type DigestFilter, type DigestLine } from "./model";
import { useDrawerT } from "./i18n";
import styles from "./NotificationDrawer.module.css";
import iconSize from "@/styles/icon-size.module.css";

/**
 * Nucleus Volt summary: grouped counts computed in the browser from the loaded items (no model call).
 * "View summary" expands the lines; choosing one filters the list, "Show everything" clears the filter.
 */

const LINE_LABELS: Record<DigestFilter, [string, string]> = {
  "visa-soon": ["digest_visa_soon", "{count, plural, one {# employee has a visa or work permit expiring in the next {window} days} other {# employees have visas or work permits expiring in the next {window} days}}"],
  expired: ["digest_expired", "{count, plural, one {# compliance item has expired} other {# compliance items have expired}}"],
  documents: ["digest_documents", "{count, plural, one {# document needs renewal} other {# documents need renewal}}"],
  approvals: ["digest_approvals", "{count, plural, one {# approval is waiting on you} other {# approvals are waiting on you}}"],
  unread: ["digest_unread", "{count, plural, one {# unread update} other {# unread updates}}"],
};

export default function NotificationDigest({ lines, active, onSelect }: { lines: DigestLine[]; active: DigestFilter | null; onSelect: (filter: DigestFilter | null) => void }) {
  const { t } = useDrawerT();
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const label = (line: DigestLine) => t(LINE_LABELS[line.filter][0], LINE_LABELS[line.filter][1], { count: line.count, window: DIGEST_WINDOW_DAYS });
  const first = lines[0];

  return (
    <section className={styles.digest} aria-label={t("digest_brand", "Nucleus Volt summary")}>
      <div className={styles.digestHead}>
        <Spark className={`${styles.digestIcon} ${iconSize.s18}`} aria-hidden="true" />
        <span className={styles.digestBrand}>{t("digest_brand", "Nucleus Volt summary")}</span>
        {lines.length > 0 && (
          <button type="button" className={styles.linkBtn} aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded((v) => !v)}>
            {expanded ? t("digest_hide", "Hide summary") : t("digest_view", "View summary")}
          </button>
        )}
      </div>
      {!first && <p className={styles.digestText}>{t("digest_empty", "Nothing needs your attention.")}</p>}
      {first && !expanded && <p className={styles.digestText}>{label(first)}</p>}
      {expanded && (
        <ul id={listId} className={styles.digestLines}>
          {lines.map((line) => (
            <li key={line.filter}>
              <button type="button" className={`${styles.digestLine} ${active === line.filter ? styles.digestLineActive : ""}`} aria-pressed={active === line.filter} onClick={() => onSelect(active === line.filter ? null : line.filter)}>
                {label(line)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {active && (
        <button type="button" className={styles.linkBtn} onClick={() => onSelect(null)}>{t("digest_clear", "Show everything")}</button>
      )}
    </section>
  );
}
