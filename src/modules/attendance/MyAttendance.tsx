"use client";

import { missingText } from "@/lib/display/missing";
import { DoorOpen, UserCheck } from "lucide-react";
import { Alert, Button, ErrorState, Panel, SkeletonRows, cx } from "@/design/redesign/ui";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useSession } from "./data";
import { clockLabel, hm, hmZero, monthKey, monthOf } from "./format";
import { useAtt } from "./i18n";
import { MonthView } from "./month";
import styles from "./Attendance.module.css";

const FULL_SHARE = 100;

/** The signed-in employee's day today and their month. */
export default function MyAttendance({ employeeId, canDecide, canRequest, onRequestRegularisation, onRequestGatePass }: {
  employeeId: string; canDecide: boolean; canRequest: boolean;
  onRequestRegularisation: (date?: string) => void; onRequestGatePass: () => void;
}) {
  const { t, locale } = useAtt("Mine");
  const period = monthKey(monthOf(new Date()));
  const session = useSession(employeeId, period);
  const data = session.data;
  const quota = data?.gatePassQuota;
  const ceiling = quota && quota.ceilingMinutes > 0 ? quota.ceilingMinutes : null;
  const share = quota && ceiling ? Math.min(FULL_SHARE, Math.round((quota.usedMinutes / ceiling) * FULL_SHARE)) : 0;
  const checkedIn = clockLabel(data?.session.checkedInAt, locale);
  const usedLabel = quota ? hmZero(quota.usedMinutes) : null;

  return (
    <div className={styles.section}>
      <Panel flush>
        {session.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(session.error)} onRetry={() => void session.mutate()} /></div>
          : !data ? <SkeletonRows rows={2} columns={3} />
            : (
              <div className={styles.today}>
                <div className={styles.todayItem}>
                  <span className={styles.statLabel}>{t("today")}</span>
                  {data.session.open ? (
                    <>
                      <span className={styles.todayValue}><span className={cx(styles.liveDot)} aria-hidden="true" />{checkedIn ? t("checked_in_at", { time: checkedIn }) : t("checked_in")}</span>
                      <span className={styles.statNote}>{t("so_far", { time: hm(data.session.elapsedMinutes) })}</span>
                    </>
                  ) : (
                    <>
                      <span className={styles.todayValue}>{checkedIn ? t("checked_out", { time: checkedIn }) : t("no_punch")}</span>
                      <span className={styles.statNote}>{t("punch_source")}</span>
                    </>
                  )}
                </div>
                <div className={styles.todayItem}>
                  <span className={styles.statLabel}>{t("shift")}</span>
                  {data.shift.shiftCode ? (
                    <>
                      <span className={styles.todayValue}>{data.shift.startsAt && data.shift.endsAt
                        ? t("shift_window", { name: data.shift.shiftName ?? data.shift.shiftCode, from: data.shift.startsAt, to: data.shift.endsAt })
                        : data.shift.shiftName ?? data.shift.shiftCode}</span>
                      <span className={styles.statNote}>{data.shift.graceMinutes !== null ? t("grace_note", { minutes: data.shift.graceMinutes }) : t("shift_code_note", { code: data.shift.shiftCode })}</span>
                    </>
                  ) : (
                    <>
                      <span className={styles.todayValue}>{t("no_shift")}</span>
                      <span className={styles.statNote}>{t("no_shift_note")}</span>
                    </>
                  )}
                </div>
                <div className={styles.todayItem}>
                  <span className={styles.statLabel}>{t("gate_month")}</span>
                  <span className={styles.todayValue}>{quota && usedLabel ? (ceiling ? t("gate_used_of", { used: usedLabel, ceiling: hm(ceiling) }) : t("gate_used", { used: usedLabel })) : missingText(locale)}</span>
                  {ceiling && <span className={styles.quotaBar} role="progressbar" aria-label={t("quota_aria")} aria-valuenow={share} aria-valuemin={0} aria-valuemax={FULL_SHARE}><span style={{ "--share": `${share}%` } as React.CSSProperties} className={cx(styles.quotaFill, share >= FULL_SHARE && styles.quotaFull)} /></span>}
                  <span className={styles.statNote}>{quota?.requestsRemaining !== null && quota?.requestsRemaining !== undefined ? t("passes_left", { count: quota.requestsRemaining }) : t("no_limit")}</span>
                </div>
                {canRequest && (
                  <div className={styles.todayActions}>
                    <Button icon={UserCheck} onClick={() => onRequestRegularisation()}>{t("request_correction")}</Button>
                    <Button icon={DoorOpen} onClick={onRequestGatePass}>{t("request_gate_pass")}</Button>
                  </div>
                )}
              </div>
            )}
      </Panel>

      <Panel title={t("my_month")} subtitle={t("my_month_sub")}>
        <MonthView employeeId={employeeId} canDecide={canDecide} canRequest={canRequest} onRequestRegularisation={(date) => onRequestRegularisation(date)} />
      </Panel>
      {!canRequest && <Alert tone="info">{t("ask_hr")}</Alert>}
    </div>
  );
}
