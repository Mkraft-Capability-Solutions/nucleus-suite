"use client";

import { useState } from "react";
import { CheckCircle2, CircleSlash, RefreshCw, ShieldAlert, Sparkles, TriangleAlert } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, EmptyState, InlineError, KitDialog, Pill, SkeletonStack, type FootStatusValue } from "@/components/ui/dialog-kit";
import { errorMessage, newIdempotencyKey, sendJson, type Anomaly } from "./attendanceApi";
import popup from "./AttendancePopups.module.css";
import type { Resource } from "./useResource";
import { formatDate, type Tr } from "./useAttendanceText";

type Notify = (title: string, message: string, tone: "success" | "error" | "info") => void;
type Action = "RESOLVE" | "WAIVE" | "ESCALATE";

const CLOSED = new Set(["resolved", "waived", "escalated", "closed", "rejected"]);
export function isOpenAnomaly(anomaly: Anomaly): boolean {
  return !CLOSED.has(anomaly.status.trim().toLowerCase());
}

function reasonFor(tr: Tr, action: Action, anomaly: Anomaly): string {
  const name = anomaly.employeeName ?? anomaly.employeeCode ?? tr("text_not_available", "Not available");
  switch (action) {
    case "RESOLVE": return tr("text_anomaly_reason_resolve", "Resolved after review for {name}", { name });
    case "WAIVE": return tr("text_anomaly_reason_waive", "Waived as a false positive for {name}", { name });
    case "ESCALATE": return tr("text_anomaly_reason_escalate", "Escalated to the plant supervisor for {name}", { name });
    default: {
      const unreachable: never = action;
      return String(unreachable);
    }
  }
}

/** Open anomalies from GET /api/v1/attendance/anomalies (viewer popup); each decision is POSTed and the list reloads after success. */
export default function AnomalyModal({ tr, locale, open, anomalies, onClose, onChanged, notify }: {
  tr: Tr;
  locale: string;
  open: boolean;
  anomalies: Resource<Anomaly[]>;
  onClose: () => void;
  onChanged: () => void;
  notify: Notify;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failures, setFailures] = useState<Record<string, string>>({});
  const items = anomalies.status === "ready" ? anomalies.data.filter(isOpenAnomaly) : [];
  const missing = tr("text_not_available", "Not available");

  const resolve = async (anomaly: Anomaly, action: Action): Promise<boolean> => {
    try {
      await sendJson(`/api/v1/attendance/anomalies/${encodeURIComponent(anomaly.id)}/resolve`, { action, reason: reasonFor(tr, action, anomaly) }, newIdempotencyKey(), tr("text_anomaly_failed", "The decision could not be saved."));
      setFailures((current) => { const next = { ...current }; delete next[anomaly.id]; return next; });
      return true;
    } catch (error) {
      setFailures((current) => ({ ...current, [anomaly.id]: errorMessage(error, tr("text_anomaly_failed", "The decision could not be saved.")) }));
      return false;
    }
  };

  const one = async (anomaly: Anomaly, action: Action) => {
    setBusy(anomaly.id);
    const done = await resolve(anomaly, action);
    setBusy(null);
    if (done) {
      notify(tr("text_anomaly_saved_title", "Anomaly updated"), reasonFor(tr, action, anomaly), action === "RESOLVE" ? "success" : "info");
      onChanged();
    }
  };

  const all = async () => {
    setBusy("ALL");
    let ok = 0;
    for (const anomaly of items) {
      if (await resolve(anomaly, "RESOLVE")) ok += 1;
    }
    setBusy(null);
    const failed = items.length - ok;
    notify(failed === 0 ? tr("text_all_resolved_title", "All resolved") : tr("text_some_failed_title", "Some anomalies were not resolved"),
      tr("text_resolved_count", "{ok} resolved, {failed} failed.", { ok, failed }), failed === 0 ? "success" : "error");
    onChanged();
  };

  const status: FootStatusValue = anomalies.status === "error"
    ? { tone: "failed", text: anomalies.message }
    : anomalies.status !== "ready" ? { tone: "loading", text: tr("text_loading", "Loading…") }
      : items.length === 0 ? { tone: "ready", text: tr("text_all_anomalies_resolved", "All anomalies resolved") }
        : { tone: "warn", text: tr("text_anomaly_foot", "{count, plural, one {# anomaly waits} other {# anomalies wait}} for review. Resolve all records each one as resolved after review.", { count: items.length }) };

  return (
    <KitDialog archetype="viewer" open={open} onClose={onClose} busy={busy !== null} labelledBy="anomaly-review-title">
      <DialogFrame as="div" titleId="anomaly-review-title" title={tr("text_ai_shift_anomaly_intelligence_review_que", "AI Shift & Anomaly Intelligence — Review Queue")}
        subtitle={tr("text_anomaly_intro", "Attendance exceptions recorded by the engine and waiting for review.")} icon={Sparkles} tone="warn"
        headerExtra={anomalies.status === "ready" ? <Pill tone={items.length ? "warn" : "ok"} icon={items.length ? TriangleAlert : CheckCircle2}>{tr("text_anomaly_open_count", "{count} open", { count: items.length })}</Pill> : null}
        onClose={onClose} closeLabel={tr("text_close", "Close")} closeDisabled={busy !== null} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy !== null}>{tr("text_close", "Close")}</DialogButton>
            {items.length > 0 ? (
              <DialogButton variant="primary" intent="success" icon={CheckCircle2} busy={busy === "ALL"} disabled={busy !== null} onClick={() => { void all(); }}>
                {tr("text_resolve_all_count", "Resolve all flagged ({count})", { count: items.length })}
              </DialogButton>
            ) : null}
          </>
        )}>
        <DialogBody>
          {anomalies.status === "error" ? (
            <InlineError message={anomalies.message} action={<DialogButton variant="ghost" icon={RefreshCw} onClick={onChanged}>{tr("text_retry", "Retry")}</DialogButton>} />
          ) : anomalies.status !== "ready" ? (
            <SkeletonStack shapes={["card", "card", "card"]} label={tr("text_loading", "Loading…")} />
          ) : items.length === 0 ? (
            <EmptyState icon={CheckCircle2} tone="ok" title={tr("text_all_anomalies_resolved", "All anomalies resolved")} body={tr("text_no_pending_biometric_or_schedule_anomali", "No pending biometric or schedule anomalies require HR review.")} />
          ) : (
            <ul className={popup.list} aria-live="polite" aria-label={tr("text_anomaly_list", "Open anomalies")}>
              {items.map((anomaly) => (
                <li key={anomaly.id} className={popup.card}>
                  <div className={popup.cardText}>
                    <div className={popup.cardTop}>
                      <p className={popup.cardTitle}>{anomaly.employeeName ?? anomaly.employeeCode ?? missing}</p>
                      <Pill tone="warn" icon={ShieldAlert}>{anomaly.kind}</Pill>
                      <Pill tone="neutral">{formatDate(locale, anomaly.date) ?? missing}</Pill>
                    </div>
                    {anomaly.detail ? <p className={popup.cardMeta}>{anomaly.detail}</p> : null}
                    <p className={popup.cardMeta}>{tr("text_anomaly_status", "Status: {status}", { status: anomaly.status })}</p>
                  </div>
                  <div className={popup.cardActions}>
                    <DialogButton icon={CircleSlash} disabled={busy !== null} onClick={() => { void one(anomaly, "WAIVE"); }}>{tr("text_waive_false_positive", "Waive / False Positive")}</DialogButton>
                    <DialogButton icon={TriangleAlert} disabled={busy !== null} onClick={() => { void one(anomaly, "ESCALATE"); }}>{tr("text_escalate_to_supervisor", "Escalate to Supervisor")}</DialogButton>
                    <DialogButton variant="primary" intent="success" icon={CheckCircle2} busy={busy === anomaly.id} disabled={busy !== null} onClick={() => { void one(anomaly, "RESOLVE"); }}>{tr("text_resolve", "Resolve")}</DialogButton>
                  </div>
                  {failures[anomaly.id] ? <div className={popup.cardError}><InlineError message={failures[anomaly.id]} /></div> : null}
                </li>
              ))}
            </ul>
          )}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
