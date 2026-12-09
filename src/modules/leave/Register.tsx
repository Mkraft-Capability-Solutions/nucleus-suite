"use client";

import { useState } from "react";
import { Check, Inbox, Search, Undo2, X } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { PagedRows } from "@/components/Common/usePagedRows";
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Input, Panel, SkeletonRows, Textarea, cx, ui } from "@/design/redesign/ui";
import { userErrorMessage } from "@/lib/errors/user-message";
import { FilterPills, PersonCell, StatStrip, Stacked, useNotify } from "./shared";
import { decideLeave, useRegister, type RegisterRow } from "./data";
import { EarlyReturnDrawer } from "./MyLeave";
import { LEAVE_NS, canReturnEarly, isPending, isoToday, leaveName, rangeLabel, requestState } from "./format";
import { notAvailableText } from "@/lib/not-available";
import styles from "./Leave.module.css";

const NS = "modules.Leave.Register";
/** The register endpoint returns this many newest requests. */
const REGISTER_PAGE_LIMIT = 100;

type Mode = "approvals" | "all";
type StageFilter = "all" | "pending_supervisor" | "pending_hod" | "pending_hr";
type StatusFilter = "all" | "pending" | "approved" | "rejected";

/**
 * Leave requests for approvers and HR. "approvals" lists what awaits a decision (never one's own:
 * the API refuses self-approval); "all" is the organisation's register with search and filters.
 * `scope` limits a manager to their reporting line.
 */
export default function Register({ mode, canApprove, canRecordReturn, selfId, scope }: {
  mode: Mode; canApprove: boolean; canRecordReturn: boolean; selfId: string | null; scope: Set<string> | null;
}) {
  const { t, locale } = useTranslation();
  const notify = useNotify();
  const register = useRegister();
  const [stage, setStage] = useState<StageFilter>("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<RegisterRow | null>(null);
  const [comment, setComment] = useState("");
  const [commentError, setCommentError] = useState(false);
  const [returning, setReturning] = useState<RegisterRow | null>(null);
  const today = isoToday();
  const fallback = t(LEAVE_NS, "leave_fallback");

  const inScope = (register.data ?? []).filter((row) => !scope || scope.has(row.employee_id));
  const awaiting = inScope.filter((row) => isPending(row.raw_status) && row.employee_id !== selfId);
  const needle = query.trim().toLowerCase();
  const base = mode === "approvals" ? awaiting : inScope;
  const rows = base
    .filter((row) => mode !== "approvals" || stage === "all" || row.raw_status === stage)
    .filter((row) => mode !== "all" || status === "all" || (status === "pending" ? isPending(row.raw_status) : row.raw_status === status))
    .filter((row) => !needle || `${row.employee_name} ${row.employee_code} ${row.department} ${leaveName(row.leave_type, row.leave_type_name, fallback)}`.toLowerCase().includes(needle));
  const countStage = (value: StageFilter) => awaiting.filter((row) => value === "all" || row.raw_status === value).length;

  async function decide(row: RegisterRow, approve: boolean, note?: string) {
    setBusy(row.id);
    try {
      await decideLeave(row.id, approve, note);
      notify.success(t(NS, approve ? "approved_title" : "rejected_title"), `${row.employee_name ?? t(LEAVE_NS, "employee_fallback")} · ${rangeLabel(row.starts_on, row.ends_on, locale)}`);
      void register.mutate();
    } catch (cause) {
      notify.error(t(NS, "not_saved"), userErrorMessage(cause));
    } finally {
      setBusy(null);
      setRejecting(null);
      setComment("");
      setCommentError(false);
    }
  }

  return (
    <div className={styles.section}>
      {mode === "approvals" && (
        <StatStrip label={t(NS, "strip_label")} items={[
          { label: t(NS, "strip_label"), value: awaiting.length },
          { label: t(NS, "strip_managers"), value: countStage("pending_supervisor") },
          { label: t(NS, "strip_hods"), value: countStage("pending_hod") },
          { label: t(NS, "strip_hr"), value: countStage("pending_hr") },
        ]} />
      )}
      <div className={styles.toolbar}>
        {mode === "approvals" ? (
          <FilterPills label={t(NS, "filter_step")} value={stage} onChange={setStage} options={[
            { value: "all", label: t(NS, "step_all") }, { value: "pending_supervisor", label: t(NS, "step_manager") }, { value: "pending_hod", label: t(NS, "step_hod") }, { value: "pending_hr", label: t(NS, "step_hr") },
          ]} />
        ) : (
          <FilterPills label={t(NS, "filter_status")} value={status} onChange={setStatus} options={[
            { value: "all", label: t(NS, "status_all") }, { value: "pending", label: t(LEAVE_NS, "state_awaiting") }, { value: "approved", label: t(LEAVE_NS, "state_approved") }, { value: "rejected", label: t(LEAVE_NS, "state_rejected") },
          ]} />
        )}
        <div className={ui.searchBox}><Search aria-hidden="true" /><Input type="search" aria-label={t(NS, "search_aria")} placeholder={t(NS, "search_placeholder")} value={query} onChange={(event) => setQuery(event.target.value)} /></div>
      </div>
      <Panel flush fill>
        {register.error ? <div className={styles.pad}><ErrorState message={userErrorMessage(register.error)} onRetry={() => void register.mutate()} /></div>
          : !register.data ? <SkeletonRows rows={5} columns={6} />
            : rows.length === 0 ? (
              <EmptyState icon={Inbox} title={t(NS, mode === "approvals" ? (awaiting.length ? "empty_nomatch" : "empty_approvals") : "empty_all")}>
                {mode === "approvals" && !awaiting.length ? t(NS, "empty_approvals_hint") : undefined}
              </EmptyState>
            ) : (
              <PagedRows<RegisterRow> rows={rows}>
                {(pageRows, pager) => (
                  <>
                    <div className={ui.tableWrap}>
                      <table className={ui.table}>
                        <thead><tr><th>{t(LEAVE_NS, "col_employee")}</th><th>{t(LEAVE_NS, "col_leave")}</th><th>{t(LEAVE_NS, "col_dates")}</th><th className={ui.numeric}>{t(LEAVE_NS, "col_days")}</th><th className={styles.hideSm}>{t(LEAVE_NS, "col_reason")}</th><th>{t(LEAVE_NS, "col_status")}</th><th aria-label={t(LEAVE_NS, "col_action")} /></tr></thead>
                        <tbody>
                          {pageRows.map((row) => {
                            const state = requestState(row.raw_status, row.ends_on);
                            const pending = isPending(row.raw_status);
                            const own = row.employee_id === selfId;
                            return (
                              <tr key={row.id}>
                                <td><Stacked main={<PersonCell name={row.employee_name} code={row.employee_code} />} sub={row.department ?? undefined} /></td>
                                <td>{leaveName(row.leave_type, row.leave_type_name, fallback)}</td>
                                <td className={ui.nowrap}><Stacked main={rangeLabel(row.starts_on, row.ends_on, locale)} sub={row.actual_return_date ? t(NS, "back_on", { date: rangeLabel(row.actual_return_date, row.actual_return_date, locale) }) : undefined} /></td>
                                <td className={ui.numeric}>{row.requested_days}</td>
                                <td className={cx(styles.hideSm, styles.reason)}><Stacked main={row.reason ?? notAvailableText(locale)} sub={row.handover_person_name ? t(NS, "handover", { name: row.handover_person_name }) : undefined} /></td>
                                <td><Badge tone={state.tone}>{t(LEAVE_NS, `state_${state.key}`)}</Badge></td>
                                <td className={styles.rowActions}>
                                  {canApprove && pending && !own && (
                                    <span className={styles.decision}>
                                      <Button intent="success" size="sm" icon={Check} loading={busy === row.id} onClick={() => void decide(row, true)}>{t(NS, "approve")}</Button>
                                      <Button intent="danger" size="sm" variant="ghost" icon={X} disabled={busy === row.id} onClick={() => setRejecting(row)}>{t(NS, "reject")}</Button>
                                    </span>
                                  )}
                                  {canRecordReturn && canReturnEarly(row.raw_status, row.starts_on, row.ends_on, today) && <Button size="sm" icon={Undo2} onClick={() => setReturning(row)}>{t(LEAVE_NS, "back_early")}</Button>}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    {pager}
                  </>
                )}
              </PagedRows>
            )}
      </Panel>
      {mode === "all" && (register.data?.length ?? 0) >= REGISTER_PAGE_LIMIT && <p className={styles.footNote}>{t(NS, "newest_note", { count: REGISTER_PAGE_LIMIT })}</p>}

      <ConfirmDialog open={rejecting !== null} title={t(NS, "reject_title")} confirmLabel={t(NS, "reject")} cancelLabel={t(LEAVE_NS, "cancel")} tone="danger"
        onCancel={() => { setRejecting(null); setComment(""); setCommentError(false); }}
        onConfirm={() => { if (!comment.trim()) { setCommentError(true); return; } if (rejecting) void decide(rejecting, false, comment.trim()); }}>
        <span className={styles.confirmText}>{rejecting ? t(NS, "reject_body", { who: rejecting.employee_name ?? t(LEAVE_NS, "employee_fallback"), type: leaveName(rejecting.leave_type, rejecting.leave_type_name, fallback), dates: rangeLabel(rejecting.starts_on, rejecting.ends_on, locale), days: t(LEAVE_NS, "days", { count: rejecting.requested_days }) }) : ""}</span>
        <Textarea label={t(NS, "reject_reason")} id="leave-reject-comment" rows={2} maxLength={1000} value={comment} onChange={(event) => setComment(event.target.value)} aria-invalid={commentError} />
        {commentError && <span className={styles.fieldError}>{t(NS, "reject_reason_required")}</span>}
      </ConfirmDialog>
      {returning && <EarlyReturnDrawer request={returning} who={returning.employee_name ?? undefined} onClose={() => setReturning(null)} onSaved={() => { setReturning(null); void register.mutate(); }} />}
    </div>
  );
}
