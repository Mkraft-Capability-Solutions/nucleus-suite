"use client";

import { useEffect, useState } from "react";
import { Download, Fingerprint, History, RefreshCcw, ScanLine, Users } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { downloadPrintableDocument, escapePrintText } from "@/utils/exportUtils";
import {
  Callout, DialogBody, DialogButton, DialogFrame, DialogSection, InlineError, KitDialog, Pill, SkeletonStack, StatTiles,
  type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { NS, errorText, formatMinor, formatNumber, formatPercent, getData, type Loadable, type ReconciliationDetail, type Translate } from "./api";
import { AuditTrail, WorkerLogTable } from "./DrilldownParts";
import { verdictLabel, verdictTone } from "./labels";

/**
 * One invoice's per-worker turnstile breakdown and audit trail from GET /api/v1/contractors/reconciliation/{id}, shown
 * in the viewer archetype: totals as tiles, the worker table, the audit trail beside it, and the printable sheet.
 */

const TITLE_ID = "cw-drilldown-title";

export default function ReconciliationDrilldown({ t, id, onClose }: { t: Translate; id: string; onClose: () => void }) {
  const { locale } = useTranslation();
  const [state, setState] = useState<Loadable<ReconciliationDetail>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const failed = t(`${NS}.text_detail_load_failed`, "The invoice breakdown could not be loaded.");
    getData<ReconciliationDetail>(`/api/v1/contractors/reconciliation/${encodeURIComponent(id)}`, failed, controller.signal)
      .then(({ data }) => setState({ status: "ready", data }))
      .catch((error: unknown) => { if (!controller.signal.aborted) setState({ status: "error", message: errorText(error, failed) }); });
    return () => controller.abort();
  }, [id, t, attempt]);

  const hrs = (value: number) => t(`${NS}.text_hours_value`, "{hours} hrs", { hours: formatNumber(locale, value) });
  const date = (iso: string) => new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
  const rec = state.status === "ready" ? state.data : null;

  const download = () => {
    if (!rec) return;
    // downloadPrintableDocument inserts its arguments as markup; vendor and worker names are user data.
    const e = escapePrintText;
    downloadPrintableDocument(e(`Vendor_Recon_${rec.agencyName.replace(/\s+/g, "_")}_${rec.period}`), {
      [e(t(`${NS}.text_vendor_agency`, "Vendor / Agency"))]: e(rec.agencyName),
      [e(t(`${NS}.text_billing_period`, "Billing period"))]: e(rec.period),
      [e(t(`${NS}.text_vendor_billed`, "Vendor billed"))]: e(`${hrs(rec.billedHours)} · ${formatMinor(locale, rec.billedMinor, rec.currency)}`),
      [e(t(`${NS}.text_gate_turnstile`, "Gate turnstile"))]: e(`${hrs(rec.verifiedHours)} · ${formatMinor(locale, rec.verifiedMinor, rec.currency)}`),
      [e(t(`${NS}.text_variance`, "Variance"))]: e(`${hrs(rec.deltaHours)} (${formatPercent(locale, rec.variancePct)})`),
      [e(t(`${NS}.text_status`, "Status"))]: e(verdictLabel(t, rec.verdict)),
    }, [t(`${NS}.text_badge_id`, "Badge ID"), t(`${NS}.text_contract_worker`, "Contract worker"), t(`${NS}.text_col_trade`, "Trade / Role"),
      t(`${NS}.text_agency_billed`, "Agency billed"), t(`${NS}.text_biometric_turnstile`, "Biometric turnstile"), t(`${NS}.text_variance`, "Variance")].map(e),
    rec.workerLogs.map((w) => [w.workerCode, w.workerName, w.trade, formatNumber(locale, w.billedHours), formatNumber(locale, w.verifiedHours), formatNumber(locale, w.deltaHours)].map(e)));
  };

  const overGate = rec ? rec.workerLogs.filter((w) => w.deltaHours > 0).length : 0;
  const status: FootStatusValue | null = state.status === "loading"
    ? { tone: "loading", text: t(`${NS}.text_detail_loading`, "Loading worker logs…") }
    : state.status === "error"
      ? { tone: "failed", text: state.message }
      : rec ? {
        tone: overGate > 0 ? "warn" : "ready",
        text: t(`${NS}.text_drill_foot`, "{workers, plural, one {# worker} other {# workers}} compared; {over, plural, one {# billed above the gate} other {# billed above the gate}}.", { workers: rec.workerLogs.length, over: overGate }),
      } : null;

  return (
    <KitDialog archetype="viewer" open onClose={onClose} labelledBy={TITLE_ID}>
      <DialogFrame as="div" titleId={TITLE_ID} icon={ScanLine} tone="info" onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")}
        title={rec ? t(`${NS}.text_drilldown_title`, "Turnstile punch drilldown: {agency}", { agency: rec.agencyName }) : t(`${NS}.text_drilldown_title_plain`, "Turnstile punch drilldown")}
        subtitle={rec ? [rec.site || t(`${NS}.text_no_site`, "Site not linked"), rec.period].join(" · ") : undefined}
        headerExtra={rec ? <Pill tone={verdictTone(rec.verdict)}>{verdictLabel(t, rec.verdict)}</Pill> : undefined}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose}>{t(`${NS}.text_close`, "Close")}</DialogButton>
            <DialogButton variant="primary" icon={Download} onClick={download} disabled={!rec} title={t(`${NS}.title_download_vendor_reconciliation_invoice_s`, "Download Vendor Reconciliation Invoice Sheet")}>
              {t(`${NS}.text_download_sheet`, "Download reconciliation sheet")}
            </DialogButton>
          </>
        )}>
        {state.status === "loading" && <DialogBody><SkeletonStack shapes={["card", "block", "line", "line", "line"]} label={t(`${NS}.text_detail_loading`, "Loading worker logs…")} /></DialogBody>}
        {state.status === "error" && (
          <DialogBody>
            <InlineError message={state.message} action={(
              <DialogButton variant="ghost" icon={RefreshCcw} onClick={() => { setState({ status: "loading" }); setAttempt((n) => n + 1); }}>{t(`${NS}.text_retry`, "Retry")}</DialogButton>
            )} />
          </DialogBody>
        )}
        {rec && (
          <DialogBody asideWidth="lg" asideLabel={t(`${NS}.text_audit_trail`, "Audit trail")} aside={(
            <>
              <DialogSection id="cw-drill-audit" icon={History} tone="info" title={t(`${NS}.text_audit_trail`, "Audit trail")}>
                <AuditTrail t={t} entries={rec.auditTrail} formatDate={date} />
              </DialogSection>
              {overGate > 0 && (
                <Callout tone="warn" title={t(`${NS}.text_over_gate_title`, "Hours billed above the gate")}>
                  {t(`${NS}.text_over_gate_body`, "{over, plural, one {# worker is} other {# workers are}} billed for more hours than the turnstile recorded.", { over: overGate })}
                </Callout>
              )}
            </>
          )}>
            <StatTiles items={[
              { id: "billed", icon: Fingerprint, label: t(`${NS}.text_vendor_billed`, "Vendor billed"), value: formatMinor(locale, rec.billedMinor, rec.currency), note: hrs(rec.billedHours) },
              { id: "verified", icon: ScanLine, tone: "ok", label: t(`${NS}.text_gate_turnstile`, "Gate turnstile"), value: formatMinor(locale, rec.verifiedMinor, rec.currency), note: hrs(rec.verifiedHours) },
              { id: "variance", tone: rec.deltaHours > 0 ? "danger" : "neutral", label: t(`${NS}.text_variance`, "Variance"), value: hrs(rec.deltaHours), note: formatPercent(locale, rec.variancePct) },
              { id: "workers", icon: Users, hue: 4, label: t(`${NS}.text_workers`, "Workers"), value: formatNumber(locale, rec.workerCount, 0) },
            ]} />
            <DialogSection id="cw-drill-workers" icon={Users} tone="info" title={t(`${NS}.text_worker_logs`, "Worker logs")}>
              <WorkerLogTable t={t} rows={rec.workerLogs} hrs={hrs} />
            </DialogSection>
          </DialogBody>
        )}
      </DialogFrame>
    </KitDialog>
  );
}
