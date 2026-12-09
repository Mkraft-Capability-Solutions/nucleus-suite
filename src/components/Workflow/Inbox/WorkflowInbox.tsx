"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "@/context/I18nContext";
import { decide, listInbox, slaTone, type Decision, type InboxTask } from "./client";
import { FilledField } from "@/components/Common/FilledField";
import styles from "./Inbox.module.css";

export const WORKFLOW_INBOX_NS = "workflow.inbox";
const MIN_REJECT_REASON = 3;

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; items: InboxTask[] };

const TONE_CLASS: Record<"ok" | "soon" | "overdue", string> = { ok: styles.badgeOk, soon: styles.badgeSoon, overdue: styles.badgeOverdue };

/** Unified approval inbox: every pending workflow task of the caller (own and delegated) with SLA badges. */
export default function WorkflowInbox() {
  const { t, locale } = useTranslation();
  const k = useCallback((key: string, params?: Record<string, string | number>) => t(WORKFLOW_INBOX_NS, key, params ?? {}), [t]);
  const errorText = useCallback((messageKey: string | null, fallback: string) => {
    if (!messageKey) return fallback;
    const [, , code] = messageKey.split(".");
    return code ? t("workflow.errors", code, {}) : fallback;
  }, [t]);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [comments, setComments] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [decided, setDecided] = useState<Record<string, boolean>>({});
  const dates = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }), [locale]);

  const refresh = useCallback(() => {
    setLoad({ status: "loading" });
    void listInbox(k("error")).then((result) => {
      setLoad(result.ok ? { status: "ready", items: result.data.items } : { status: "error", message: errorText(result.error.messageKey, k("error")) });
    });
  }, [k, errorText]);

  useEffect(() => {
    let active = true;
    void listInbox(k("error")).then((result) => {
      if (!active) return;
      setLoad(result.ok ? { status: "ready", items: result.data.items } : { status: "error", message: errorText(result.error.messageKey, k("error")) });
    });
    return () => { active = false; };
  }, [k, errorText]);

  const act = async (task: InboxTask, decision: Decision) => {
    const comment = comments[task.taskId] ?? "";
    if (decision === "reject" && comment.trim().length < MIN_REJECT_REASON) {
      setProblems((current) => ({ ...current, [task.taskId]: k("rejectReason") }));
      return;
    }
    setBusy(task.taskId);
    setProblems((current) => ({ ...current, [task.taskId]: "" }));
    const result = await decide(task, decision, comment, crypto.randomUUID(), k("error"));
    setBusy(null);
    if (!result.ok) {
      setProblems((current) => ({ ...current, [task.taskId]: errorText(result.error.messageKey, result.error.message) }));
      return;
    }
    setDecided((current) => ({ ...current, [task.taskId]: true }));
    setLoad((current) => (current.status === "ready" ? { status: "ready", items: current.items.filter((item) => item.taskId !== task.taskId) } : current));
  };

  return (
    <section className={styles.page} aria-labelledby="workflow-inbox-title">
      <header className={styles.header}>
        <h1 id="workflow-inbox-title" className={styles.title}>{k("title")}</h1>
        <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={refresh}>{k("retry")}</button>
      </header>
      {Object.values(decided).some(Boolean) && <p className={styles.done} role="status">{k("decided")}</p>}
      {load.status === "loading" && (
        <div aria-busy="true" aria-label={k("loading")}>
          <div className={styles.skeleton} />
        </div>
      )}
      {load.status === "error" && (
        <div className={styles.error} role="alert">
          <span>{load.message}</span>
          <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={refresh}>{k("retry")}</button>
        </div>
      )}
      {load.status === "ready" && load.items.length === 0 && <p className={styles.state}>{k("empty")}</p>}
      {load.status === "ready" && load.items.length > 0 && (
        <ul className={styles.list}>
          {load.items.map((task) => {
            const tone = slaTone(task.dueAt);
            const commentId = `wf-comment-${task.taskId}`;
            const problem = problems[task.taskId];
            return (
              <li key={task.taskId} className={styles.card}>
                <div className={styles.cardHead}>
                  <div>
                    <h2 className={styles.process}>{task.processName}</h2>
                    <p className={styles.step}>{task.stepName}</p>
                  </div>
                  <div className={styles.badges}>
                    {tone !== "none" && task.dueAt && (
                      <span className={`${styles.badge} ${TONE_CLASS[tone]}`}>
                        {tone === "overdue" ? k("overdue") : k("due", { due: dates.format(new Date(task.dueAt)) })}
                      </span>
                    )}
                    {task.actingFor && <span className={`${styles.badge} ${styles.badgeInfo}`}>{k("actingFor")}</span>}
                  </div>
                </div>
                <FilledField
                  as="textarea"
                  id={commentId}
                  label={k("comment")}
                  maxLength={1000}
                  value={comments[task.taskId] ?? ""}
                  error={problem || undefined}
                  onChange={(event) => setComments((current) => ({ ...current, [task.taskId]: event.target.value }))}
                />
                <div className={styles.actions}>
                  {task.kind === "approval" ? (
                    <>
                      <button data-intent="success" type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy === task.taskId} onClick={() => void act(task, "approve")}>{k("approve")}</button>
                      <button type="button" className={`${styles.btn} ${styles.btnDanger}`} disabled={busy === task.taskId} onClick={() => void act(task, "reject")}>{k("reject")}</button>
                    </>
                  ) : (
                    <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy === task.taskId} onClick={() => void act(task, "complete")}>{k("complete")}</button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
