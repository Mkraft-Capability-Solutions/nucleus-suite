"use client";

import { missingText } from "@/lib/display/missing";
import { useState } from "react";
import { Check, DoorOpen, Search, UserCheck, X } from "lucide-react";
import { Alert, Button, ConfirmDialog, EmptyState, ErrorState, Input, Panel, SkeletonRows, Textarea, cx, ui } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { decideGatePass, decideRegularisation, useGatePasses, useRegularisations, type GatePass, type Regularisation } from "./data";
import { dayLabel, hm, humanise } from "./format";
import { useAtt } from "./i18n";
import { FilterPills, PersonCell, Stacked, StatusBadge, useNotify } from "./shared";
import styles from "./Attendance.module.css";

export type Kind = "regularisations" | "gate_passes";
type Filter = "awaiting" | "approved" | "rejected" | "all";

const REG_KINDS: readonly string[] = ["missing-punch", "shift-correct", "break-correct"];
const PASS_TYPES: readonly string[] = ["personal", "official"];

const isAwaiting = (status: string) => ["submitted", "pending_approval", "pending", "draft"].includes(status.toLowerCase());
const matches = (status: string, filter: Filter) =>
  filter === "all" || (filter === "awaiting" ? isAwaiting(status) : status.toLowerCase().startsWith(filter === "approved" ? "approve" : "reject") || (filter === "approved" && status === "credited"));

export default function Requests({ canDecide, canRequest, selfOnlyRequests, selfId, showCorrections, showGatePasses, initialKind, onNewRegularisation, onNewGatePass }: {
  canDecide: boolean; canRequest: boolean; selfOnlyRequests: boolean; selfId: string | null;
  /** Which request types the organisation's plan includes. */
  showCorrections: boolean; showGatePasses: boolean; initialKind?: Kind;
  onNewRegularisation: () => void; onNewGatePass: () => void;
}) {
  const { t } = useAtt("Requests");
  const [chosen, setKind] = useState<Kind>(initialKind ?? (showCorrections ? "regularisations" : "gate_passes"));
  const kind: Kind = !showGatePasses ? "regularisations" : !showCorrections ? "gate_passes" : chosen;
  const [filter, setFilter] = useState<Filter>("awaiting");
  const [query, setQuery] = useState("");
  const regularisations = useRegularisations(showCorrections);
  const gatePasses = useGatePasses(showGatePasses);

  // The regularisation list is organisation-wide; people who cannot decide see only their own.
  const regRows = (regularisations.data ?? []).filter((row) => canDecide || (selfId !== null && row.attributes?.employee_id === selfId));
  const passRows = gatePasses.data ?? [];
  const awaitingReg = regRows.filter((row) => isAwaiting(row.status)).length;
  const awaitingPass = passRows.filter((row) => isAwaiting(row.status)).length;
  const needle = query.trim().toLowerCase();

  return (
    <div className={styles.section}>
      {selfOnlyRequests && <Alert tone="info">{t("self_only")}</Alert>}
      <div className={styles.toolbar}>
        {showCorrections && showGatePasses ? (
          <FilterPills label={t("type_aria")} value={kind} onChange={setKind} options={[
            { value: "regularisations", label: t("k_corrections"), count: awaitingReg || undefined },
            { value: "gate_passes", label: t("k_gate_passes"), count: awaitingPass || undefined },
          ]} />
        ) : <h3 className={styles.sectionTitle}>{kind === "regularisations" ? t("title_corrections") : t("title_gate_passes")}</h3>}
        <div className={styles.toolbarEnd}>
          <div className={ui.searchBox}><Search aria-hidden="true" /><Input type="search" aria-label={t("search_aria")} placeholder={t("search_ph")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
          {canRequest && (kind === "regularisations"
            ? <Button variant="primary" icon={UserCheck} onClick={onNewRegularisation}>{t("req_correction")}</Button>
            : <Button variant="primary" icon={DoorOpen} onClick={onNewGatePass}>{t("req_gate_pass")}</Button>)}
        </div>
      </div>
      <FilterPills label={t("status_aria")} value={filter} onChange={setFilter} options={[
        { value: "awaiting", label: t("f_awaiting") }, { value: "approved", label: t("f_approved") }, { value: "rejected", label: t("f_rejected") }, { value: "all", label: t("f_all") },
      ]} />
      {kind === "regularisations"
        ? <RegularisationTable rows={regRows.filter((row) => matches(row.status, filter) && (!needle || `${row.employeeName} ${row.employeeCode} ${row.reason}`.toLowerCase().includes(needle)))}
          loading={!regularisations.data && !regularisations.error} error={regularisations.error ? userErrorMessage(regularisations.error) : null} onRetry={() => void regularisations.mutate()}
          canDecide={canDecide} onChanged={() => void regularisations.mutate()} filter={filter} />
        : <GatePassTable rows={passRows.filter((row) => matches(row.status, filter) && (!needle || `${row.employee_name} ${row.employee_code} ${row.reason}`.toLowerCase().includes(needle)))}
          loading={!gatePasses.data && !gatePasses.error} error={gatePasses.error ? userErrorMessage(gatePasses.error) : null} onRetry={() => void gatePasses.mutate()}
          canDecide={canDecide} onChanged={() => void gatePasses.mutate()} filter={filter} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function RegularisationTable({ rows, loading, error, onRetry, canDecide, onChanged, filter }: {
  rows: Regularisation[]; loading: boolean; error: string | null; onRetry: () => void; canDecide: boolean; onChanged: () => void; filter: Filter;
}) {
  const { t, tc, locale } = useAtt("Requests");
  const notify = useNotify();
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Regularisation | null>(null);
  const who = (row: Regularisation) => row.employeeName ?? t("the_employee");

  async function decide(row: Regularisation, approve: boolean) {
    setBusy(row.id);
    try {
      await decideRegularisation(row.id, approve);
      notify.success(approve ? t("toast_corr_approved") : t("toast_corr_rejected"), `${who(row)} · ${dayLabel(row.date, locale)}`);
      onChanged();
    } catch (cause) {
      notify.error(t("toast_not_saved"), userErrorMessage(cause));
    } finally {
      setBusy(null);
      setRejecting(null);
    }
  }

  return (
    <Panel flush>
      {error ? <div className={styles.pad}><ErrorState message={error} onRetry={onRetry} /></div>
        : loading ? <SkeletonRows rows={4} columns={5} />
          : rows.length === 0 ? <EmptyState icon={UserCheck} title={t(`empty_corrections_${filter}`)}>{t("empty_corrections_body")}</EmptyState>
            : (
              <PagedRows<Regularisation> rows={rows}>
                {(pageRows, pager) => (
                  <>
                    <div className={ui.tableWrap}>
                      <table className={ui.table}>
                        <thead><tr><th>{t("th_employee")}</th><th>{t("th_day")}</th><th>{t("th_correction")}</th><th className={styles.hideSm}>{t("th_reason")}</th><th>{t("th_status")}</th>{canDecide && <th aria-label={t("th_decision")} />}</tr></thead>
                        <tbody>
                          {pageRows.map((row) => (
                            <tr key={row.id}>
                              <td><PersonCell name={row.employeeName} code={row.employeeCode} /></td>
                              <td className={ui.nowrap}>{dayLabel(row.date, locale)}</td>
                              <td><Stacked main={row.kind && REG_KINDS.includes(row.kind) ? t(`kind_${row.kind.replace(/-/g, "_")}`) : humanise(row.kind)} sub={[row.claimedIn && t("in_time", { time: row.claimedIn }), row.claimedOut && t("out_time", { time: row.claimedOut })].filter(Boolean).join(" · ") || undefined} /></td>
                              <td className={cx(styles.hideSm, styles.reason)}>{row.reason ?? missingText(locale)}</td>
                              <td><StatusBadge status={row.status} /></td>
                              {canDecide && (
                                <td className={styles.rowActions}>
                                  {isAwaiting(row.status) && (
                                    <span className={styles.decision}>
                                      <Button intent="success" size="sm" icon={Check} loading={busy === row.id} onClick={() => void decide(row, true)}>{t("approve")}</Button>
                                      <Button intent="danger" size="sm" variant="ghost" icon={X} disabled={busy === row.id} onClick={() => setRejecting(row)}>{t("reject")}</Button>
                                    </span>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {pager}
                  </>
                )}
              </PagedRows>
            )}
      <ConfirmDialog open={rejecting !== null} title={t("confirm_corr_title")} confirmLabel={t("reject")} cancelLabel={tc("cancel")} tone="danger" onCancel={() => setRejecting(null)} onConfirm={() => rejecting && void decide(rejecting, false)}>
        {rejecting ? t("confirm_corr_body", { name: who(rejecting), date: dayLabel(rejecting.date, locale) }) : ""}
      </ConfirmDialog>
    </Panel>
  );
}

/* ------------------------------------------------------------------ */

function GatePassTable({ rows, loading, error, onRetry, canDecide, onChanged, filter }: {
  rows: GatePass[]; loading: boolean; error: string | null; onRetry: () => void; canDecide: boolean; onChanged: () => void; filter: Filter;
}) {
  const { t, tc, locale } = useAtt("Requests");
  const notify = useNotify();
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<GatePass | null>(null);
  const [remarks, setRemarks] = useState("");
  const [remarksError, setRemarksError] = useState(false);

  async function decide(row: GatePass, approve: boolean, note?: string) {
    setBusy(row.id);
    try {
      await decideGatePass(row.id, approve, note);
      notify.success(approve ? t("toast_pass_approved") : t("toast_pass_rejected"), `${row.employee_name} · ${dayLabel(row.date, locale)}`);
      onChanged();
    } catch (cause) {
      notify.error(t("toast_not_saved"), userErrorMessage(cause));
    } finally {
      setBusy(null);
      setRejecting(null);
      setRemarks("");
      setRemarksError(false);
    }
  }

  return (
    <Panel flush>
      {error ? <div className={styles.pad}><ErrorState message={error} onRetry={onRetry} /></div>
        : loading ? <SkeletonRows rows={4} columns={6} />
          : rows.length === 0 ? <EmptyState icon={DoorOpen} title={t(`empty_passes_${filter}`)}>{t("empty_passes_body")}</EmptyState>
            : (
              <PagedRows<GatePass> rows={rows}>
                {(pageRows, pager) => (
                  <>
                    <div className={ui.tableWrap}>
                      <table className={ui.table}>
                        <thead><tr><th>{t("th_employee")}</th><th>{t("th_day")}</th><th>{t("th_time_out")}</th><th>{t("th_type")}</th><th className={styles.hideSm}>{t("th_reason")}</th><th>{t("th_status")}</th>{canDecide && <th aria-label={t("th_decision")} />}</tr></thead>
                        <tbody>
                          {pageRows.map((row) => (
                            <tr key={row.id}>
                              <td><PersonCell name={row.employee_name} code={row.employee_code} /></td>
                              <td className={ui.nowrap}>{dayLabel(row.date, locale)}</td>
                              <td className={ui.nowrap}><Stacked main={row.from_time && row.to_time ? `${row.from_time}–${row.to_time}` : missingText(locale)} sub={row.minutes ? hm(row.minutes) : undefined} /></td>
                              <td>{row.pass_type && PASS_TYPES.includes(row.pass_type) ? t(`type_${row.pass_type}`) : humanise(row.pass_type)}</td>
                              <td className={cx(styles.hideSm, styles.reason)}><Stacked main={row.reason ?? missingText(locale)} sub={row.rejection_note ?? row.decision_remarks ?? undefined} /></td>
                              <td><StatusBadge status={row.status} /></td>
                              {canDecide && (
                                <td className={styles.rowActions}>
                                  {row.status === "pending_approval" && (
                                    <span className={styles.decision}>
                                      <Button intent="success" size="sm" icon={Check} loading={busy === row.id} onClick={() => void decide(row, true)}>{t("approve")}</Button>
                                      <Button intent="danger" size="sm" variant="ghost" icon={X} disabled={busy === row.id} onClick={() => setRejecting(row)}>{t("reject")}</Button>
                                    </span>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {pager}
                  </>
                )}
              </PagedRows>
            )}
      <ConfirmDialog open={rejecting !== null} title={t("confirm_pass_title")} confirmLabel={t("reject")} cancelLabel={tc("cancel")} tone="danger" onCancel={() => { setRejecting(null); setRemarks(""); setRemarksError(false); }}
        onConfirm={() => { if (!remarks.trim()) { setRemarksError(true); return; } if (rejecting) void decide(rejecting, false, remarks.trim()); }}>
        <Textarea label={t("remarks_label", { name: rejecting?.employee_name ?? t("the_employee") })} id="gp-remarks" rows={2} maxLength={300} value={remarks} onChange={(event) => setRemarks(event.target.value)} placeholder={t("remarks_ph")} aria-invalid={remarksError} aria-describedby={remarksError ? "gp-remarks-error" : undefined} />
        {remarksError && <span id="gp-remarks-error" className={styles.fieldError}>{t("remarks_error")}</span>}
      </ConfirmDialog>
    </Panel>
  );
}
