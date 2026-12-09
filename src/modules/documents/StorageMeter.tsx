"use client";

import { useStorageUsage } from "./data";
import { formatStorage } from "./storage-format";
import { useVaultText } from "./vault-i18n";
import { useTranslation } from "@/context/I18nContext";
import styles from "./StorageMeter.module.css";
import own from './StorageMeter.module.css';

function Meter({ label, used, limit, alert }: { label: string; used: number; limit: number; alert: boolean }) {
  const { tx } = useVaultText();
  const { locale } = useTranslation();
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const text = tx("storage_used_of", { used: formatStorage(used, locale), limit: formatStorage(limit, locale) });
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <div className={styles.track} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={text}>
        <div className={`${alert ? styles.fillAlert : styles.fill ?? ''} ${own.fillDynInlineSize}`} style={{ '--ic-1': `${percent}%` }} />
      </div>
      <span className={styles.value}>{text}</span>
    </div>
  );
}

/** Used / allowed document storage from GET /api/v1/documents/storage-usage; a failed read says so, never 0. */
export default function StorageMeter({ employeeId }: { employeeId: string | null }) {
  const { tx } = useVaultText();
  const usage = useStorageUsage(employeeId);
  if (!employeeId) return null;
  return (
    <section className={styles.meter} aria-label={tx("storage_title")}>
      <h3 className={styles.title}>{tx("storage_title")}</h3>
      {usage.error ? <p className={styles.note} role="status">{tx("storage_unavailable")}</p>
        : !usage.data ? <p className={styles.note} role="status">{tx("storage_loading")}</p>
        : (
          <>
            <Meter label={tx("storage_employee")} used={usage.data.employee.usedBytes} limit={usage.data.employee.limitBytes} alert={usage.data.employee.usedBytes >= usage.data.employee.limitBytes * 0.8} />
            {usage.data.tenant && <Meter label={tx("storage_tenant")} used={usage.data.tenant.usedBytes} limit={usage.data.tenant.limitBytes} alert={usage.data.tenant.alert} />}
          </>
        )}
    </section>
  );
}
