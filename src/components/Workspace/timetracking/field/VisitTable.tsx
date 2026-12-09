"use client";

import type { FieldVisit, GeoPoint, VisitAction } from "@/lib/field-visits/visits";
import styles from "../TimeTracking.module.css";
import { badgeClass, formatCoordinate, formatDuration, formatMeters, formatTime, type Text } from "../format";
import { OUTCOME_KEY, STATUS_KEY, STATUS_TONE } from "./model";

export type RowAction = { action: VisitAction; label: string; tone: "primary" | "secondary" | "danger" };

export function Location({ tx, locale, point }: { tx: Text; locale: string; point: GeoPoint | null }) {
  if (!point) return <span className={styles.muted}>{tx("location_missing")}</span>;
  return (
    <span>
      {tx("location_value", { lat: formatCoordinate(locale, point.lat), lng: formatCoordinate(locale, point.lng) })}
      {point.accuracyM !== null && point.accuracyM !== undefined ? <span className={styles.muted}> {tx("accuracy", { meters: formatMeters(locale, point.accuracyM) })}</span> : null}
    </span>
  );
}

const TONE_CLASS = { primary: styles.btnPrimary, secondary: styles.btnSecondary, danger: styles.btnDanger } as const;

/** The day log: one row per visit with time, client / site, purpose, time on site, location, outcome and status. */
export default function VisitTable({ visits, tx, locale, now, actionsFor, onAction }: {
  visits: readonly FieldVisit[]; tx: Text; locale: string; now: Date;
  actionsFor: (visit: FieldVisit) => RowAction[]; onAction: (visit: FieldVisit, action: VisitAction) => void;
}) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{tx("col_time")}</th>
            <th scope="col">{tx("col_client")}</th>
            <th scope="col">{tx("col_purpose")}</th>
            <th scope="col" className={styles.num}>{tx("col_duration")}</th>
            <th scope="col">{tx("col_location")}</th>
            <th scope="col">{tx("col_outcome")}</th>
            <th scope="col">{tx("col_status")}</th>
            <th scope="col">{tx("col_actions")}</th>
          </tr>
        </thead>
        <tbody>
          {visits.map((visit) => {
            const from = formatTime(locale, visit.checkInAt) ?? "";
            const to = formatTime(locale, visit.checkOutAt);
            const minutes = visit.durationMinutes ?? (visit.status === "checked_in" ? Math.max(0, Math.round((now.getTime() - Date.parse(visit.checkInAt)) / 60_000)) : null);
            const actions = actionsFor(visit);
            return (
              <tr key={visit.id}>
                <td>{to ? tx("time_range", { from, to }) : <>{from} <span className={styles.muted}>{tx("in_progress")}</span></>}</td>
                <td className={styles.memberName}>
                  <strong>{visit.clientName}</strong>
                  <span className={styles.muted}>{visit.siteName}</span>
                  {visit.siteAddress ? <span className={styles.muted}>{visit.siteAddress}</span> : null}
                </td>
                <td>{visit.purpose}{visit.notes ? <div className={styles.muted}>{visit.notes}</div> : null}</td>
                <td className={styles.num}>{minutes !== null && Number.isFinite(minutes) ? formatDuration(locale, minutes) : ""}</td>
                <td><Location tx={tx} locale={locale} point={visit.checkOut ?? visit.checkIn} /></td>
                <td>{visit.outcome ? tx(OUTCOME_KEY[visit.outcome]) : ""}</td>
                <td>
                  <span className={badgeClass(STATUS_TONE[visit.status])}>{tx(STATUS_KEY[visit.status])}</span>
                  {visit.reviewReason ? <div className={styles.muted}>{tx("review_note", { reason: visit.reviewReason })}</div> : null}
                </td>
                <td>
                  <div className={styles.actions}>
                    {actions.map((item) => (
                      <button key={item.action} type="button" className={`${TONE_CLASS[item.tone]} ${styles.small}`} onClick={() => onAction(visit, item.action)}>{item.label}</button>
                    ))}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
