"use client";

import type { ReactNode } from "react";
import { AlarmClock, Clock3, UserRoundX } from "lucide-react";
import { cx } from "@/design/redesign/ui";
import { expiringSoon, peopleWithoutDocuments, recentUploads, type Explorer, type VaultDocument, type VaultScope } from "./vault-model";
import { ExpiryPill, KindIcon } from "./VaultBrowser";
import { useVaultText } from "./vault-i18n";
import styles from "./Documents.module.css";

/**
 * Shown when no document is open: recent uploads, documents expiring within 30 days, and people
 * with nothing on file (the API holds no mandatory-document rule, so "missing" means none at all).
 */
export default function VaultOverview({ documents, explorer, today, onOpen, onScope, className }: {
  documents: VaultDocument[]; explorer: Explorer | null; today: string; onOpen: (document: VaultDocument) => void; onScope: (scope: VaultScope) => void; className?: string;
}) {
  const { tx, date } = useVaultText();
  const recent = recentUploads(documents);
  const expiring = expiringSoon(documents, today);
  const missing = explorer ? peopleWithoutDocuments(explorer) : { total: 0, rows: [] };

  const docList = (list: VaultDocument[], meta: (document: VaultDocument) => ReactNode, empty: string) => list.length === 0 ? <p className={styles.muted}>{empty}</p> : (
    <ul className={styles.overviewList}>
      {list.map((document) => (
        <li key={document.id}>
          <button type="button" className={styles.overviewRow} onClick={() => onOpen(document)}>
            <KindIcon mime={document.mime} size={16} className={styles.rowKind} />
            <span className={styles.rowText}><span className={styles.rowName}>{document.title}</span><span className={styles.rowSub}>{document.employeeName}</span></span>
            {meta(document)}
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <section className={cx(styles.overview, className)} aria-label={tx("overview_label")}>
      <div className={styles.overviewBlock}>
        <h3 className={styles.detailHeading}><Clock3 size={14} aria-hidden="true" className={styles.hueText1} />{tx("overview_recent")}</h3>
        {docList(recent, (document) => <span className={styles.rowSub}>{date(document.uploadedAt)}</span>, tx("overview_recent_empty"))}
      </div>
      <div className={styles.overviewBlock}>
        <h3 className={styles.detailHeading}><AlarmClock size={14} aria-hidden="true" className={styles.hueText4} />{tx("overview_expiring")}</h3>
        {docList(expiring, (document) => <ExpiryPill expiresOn={document.expiresOn} today={today} />, tx("overview_expiring_empty"))}
      </div>
      <div className={styles.overviewBlock}>
        <h3 className={styles.detailHeading}><UserRoundX size={14} aria-hidden="true" className={styles.hueText5} />{tx("overview_missing", { count: missing.total })}</h3>
        {missing.rows.length === 0 ? <p className={styles.muted}>{tx("overview_missing_empty")}</p> : (
          <ul className={styles.overviewList}>
            {missing.rows.map(({ person, department, company }) => (
              <li key={person.id}>
                <button type="button" className={styles.overviewRow} onClick={() => onScope({ company: company.id, department: department.raw, employee: person.id })}>
                  <span className={styles.rowText}><span className={styles.rowName}>{person.name}</span><span className={styles.rowSub}>{department.name} · {company.name}</span></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
