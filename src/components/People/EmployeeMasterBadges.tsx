"use client";

import { Banknote, Globe2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import styles from "./EmployeeMasterPanel.module.css";
import { NS } from "./employee-master/fields";
import { useEmployeeMaster } from "./employee-master/hooks";
import { countdownTone, daysUntil, isRecordId, localToday } from "./employee-master/model";

/**
 * Profile-header badges from the employee master: payroll (or base) currency, expatriate flag and a visa
 * expiry warning. Decorative summary only: while loading or on error it renders nothing, and the
 * Employee master tab shows the full state (it shares the same single-flight request).
 */
export default function EmployeeMasterBadges({ employeeRef }: { employeeRef: string | null | undefined }) {
  const { t } = useTranslation();
  const employeeId = isRecordId(employeeRef) ? employeeRef : null;
  const { load } = useEmployeeMaster(employeeId);
  if (!employeeId || load.state !== "ready") return null;
  const { currency, visa } = load.view;
  const code = currency.payrollCurrency ?? currency.baseCurrency;
  const days = visa.visaExpiryDate ? daysUntil(visa.visaExpiryDate, localToday()) : null;
  const tone = days === null ? null : countdownTone(days);
  if (!code && !visa.isExpatriate && (tone === null || tone === "ok")) return null;
  return (
    <span className={styles.badgeRow}>
      {code && <span className={styles.badge}><Banknote size={12} aria-hidden="true" />{t(`${NS}.badge_currency`, { code })}</span>}
      {visa.isExpatriate && <span className={`${styles.badge} ${styles.badgeAccent}`}><Globe2 size={12} aria-hidden="true" />{t(`${NS}.badge_expatriate`)}</span>}
      {days !== null && tone !== null && tone !== "ok" && (
        <span className={`${styles.pill} ${styles[`pill_${tone}`]}`}>
          {tone === "expired" ? t(`${NS}.badge_visa_expired`) : t(`${NS}.badge_visa_expiring`, { days })}
        </span>
      )}
    </span>
  );
}
