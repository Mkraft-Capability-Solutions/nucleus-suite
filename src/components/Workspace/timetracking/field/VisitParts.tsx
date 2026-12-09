"use client";

import { useEffect, useState } from "react";
import { LocateFixed, MapPin } from "lucide-react";
import { Callout, DialogButton, FactList, type Fact } from "@/components/ui/dialog-kit";
import type { FieldVisit } from "@/lib/field-visits/visits";
import popup from "../../attendance/AttendancePopups.module.css";
import { ApiError } from "../../workspaceHttp";
import { formatCoordinate, formatDuration, formatMeters, formatTime, type Text } from "../format";
import { OUTCOME_KEY, STATUS_KEY, VISIT_ERROR_KEY } from "./model";
import { GEO_ERROR_KEY, type GeoState } from "./useGeolocation";

const MS_PER_MINUTE = 60_000;

export function failureText(error: unknown, tx: Text): string {
  const key = error instanceof ApiError && error.code ? VISIT_ERROR_KEY[error.code] : undefined;
  return key ? tx(key) : error instanceof ApiError && error.message ? error.message : tx("action_failed");
}

/** The current time, refreshed every `intervalMs` (for a live "time on site"); null until the first tick after mount. */
export function useNow(intervalMs: number): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, intervalMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}

/** Whole minutes from an ISO instant to `now`; null when either is unknown. */
export function minutesSince(iso: string, now: number | null): number | null {
  const start = Date.parse(iso);
  if (now === null || Number.isNaN(start)) return null;
  return Math.max(0, Math.floor((now - start) / MS_PER_MINUTE));
}

/** Device location capture as a summary card: what was captured (or why not) and the capture button. */
export function LocationCard({ tx, locale, state, onCapture, showError }: { tx: Text; locale: string; state: GeoState; onCapture: () => void; showError: boolean }) {
  const failed = state.status === "error" || (state.status === "idle" && showError);
  const tone = state.status === "ready" ? "ok" : failed ? "danger" : "info";
  const title = state.status === "ready" ? tx("location_captured")
    : state.status === "capturing" ? tx("capturing")
      : state.status === "error" ? tx(GEO_ERROR_KEY[state.reason])
        : showError ? tx("location_required") : tx("location_missing");
  const body = state.status === "ready"
    ? <>{tx("location_value", { lat: formatCoordinate(locale, state.point.lat), lng: formatCoordinate(locale, state.point.lng) })}<br />{tx("accuracy", { meters: formatMeters(locale, state.point.accuracyM ?? 0) })}</>
    : tx("location_why");
  return (
    <div className={popup.location} aria-live="polite" role={failed ? "alert" : undefined}>
      <Callout tone={tone} icon={MapPin} title={title}>{body}</Callout>
      <DialogButton icon={LocateFixed} onClick={onCapture} disabled={state.status === "capturing"}>{tx("capture_location")}</DialogButton>
    </div>
  );
}

/** One visit as label → value rows (client, site, address, purpose, times, duration, outcome, status). */
export function VisitFacts({ tx, locale, visit }: { tx: Text; locale: string; visit: FieldVisit }) {
  const from = formatTime(locale, visit.checkInAt) ?? visit.checkInAt;
  const to = formatTime(locale, visit.checkOutAt);
  const items: Fact[] = [
    { id: "client", label: tx("client"), value: visit.clientName },
    { id: "site", label: tx("site"), value: visit.siteName },
    ...(visit.siteAddress ? [{ id: "address", label: tx("site_address"), value: visit.siteAddress }] : []),
    { id: "purpose", label: tx("purpose"), value: visit.purpose },
    { id: "time", label: tx("col_time"), value: to ? tx("time_range", { from, to }) : tx("open_since", { time: from }) },
    ...(visit.durationMinutes !== null ? [{ id: "duration", label: tx("col_duration"), value: formatDuration(locale, visit.durationMinutes) }] : []),
    ...(visit.outcome ? [{ id: "outcome", label: tx("outcome"), value: tx(OUTCOME_KEY[visit.outcome]) }] : []),
    { id: "status", label: tx("col_status"), value: tx(STATUS_KEY[visit.status]) },
  ];
  return <FactList items={items} label={tx("visit_summary")} />;
}
