"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { FileText, Info, LifeBuoy, MessagesSquare, Send, SlidersHorizontal } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, FactList, InlineError, KitDialog, Pill, SkeletonStack, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import styles from "./HelpdeskTicketDrawer.module.css";
import { failureMessage, formatDateTime, readJson, sendJson, useSubmitKey, useT } from "./engagement-client";
import { HELPDESK_NS as NS, TICKETS_PATH, isClosedStatus, optionLabel, priorityLabel, slaLabel, slaMinutesLeft, type Option, type Ticket, type TicketMessage } from "./helpdesk-model";

/**
 * Ticket detail drawer (kit "review"): facts from the ticket row, the request text, the thread from GET …/messages,
 * a reply posted with an Idempotency-Key, and (for helpdesk agents) a status change through PATCH. Nothing changes on
 * screen until the server accepts it.
 */

type Thread = { status: "loading" } | { status: "ready"; messages: TicketMessage[] } | { status: "error"; message: string };

const REPLY_MAX = 2000;
const REPLY_FORM_ID = "helpdesk-reply-form";

export default function HelpdeskTicketDrawer({ ticket, categories, statuses, canManage, nowMs, onClose, onChanged }: {
  ticket: Ticket;
  categories: Option[];
  statuses: Option[];
  canManage: boolean;
  nowMs: number;
  onClose: () => void;
  onChanged: (ticket: Ticket | null) => void;
}) {
  const { t, locale } = useT();
  const [thread, setThread] = useState<Thread>({ status: "loading" });
  const [reply, setReply] = useState("");
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusDraft, setStatusDraft] = useState<{ base: string; value: string }>({ base: ticket.status, value: ticket.status });
  const nextStatus = statusDraft.base === ticket.status ? statusDraft.value : ticket.status;
  const setNextStatus = (value: string) => setStatusDraft({ base: ticket.status, value });
  const { keyFor, reset } = useSubmitKey();
  const closed = ticket.status === "closed";

  const fetchThread = useCallback(async (signal?: AbortSignal): Promise<Thread> => {
    const result = await readJson<{ data: TicketMessage[] }>(`${TICKETS_PATH}/${encodeURIComponent(ticket.id)}/messages`, signal);
    if (!result.ok) return { status: "error", message: failureMessage(result, t, t(`${NS}.text_thread_failed`, "The conversation could not be loaded.")) };
    return { status: "ready", messages: result.body.data };
  }, [ticket.id, t]);

  const load = useCallback(async () => setThread(await fetchThread()), [fetchThread]);

  useEffect(() => {
    const controller = new AbortController();
    fetchThread(controller.signal).then((next) => { if (!controller.signal.aborted) setThread(next); }).catch(() => undefined);
    return () => controller.abort();
  }, [fetchThread]);

  const sendReply = async (event: FormEvent) => {
    event.preventDefault();
    const text = reply.trim();
    if (!text || busy) return;
    if (text.length > REPLY_MAX) {
      setError(t(`${NS}.err_reply_long`, "Keep the reply under 2000 characters."));
      return;
    }
    const payload = { text, internal: canManage && internal };
    setBusy(true);
    setError(null);
    const result = await sendJson("POST", `${TICKETS_PATH}/${encodeURIComponent(ticket.id)}/messages`, payload, { idempotencyKey: keyFor(payload) });
    setBusy(false);
    if (!result.ok) {
      setError(failureMessage(result, t, t(`${NS}.text_reply_failed`, "Your reply could not be sent.")));
      return;
    }
    reset();
    setReply("");
    setInternal(false);
    await load();
    onChanged({ ...ticket, messageCount: ticket.messageCount + 1 });
  };

  const changeStatus = async () => {
    if (nextStatus === ticket.status || busy) return;
    setBusy(true);
    setError(null);
    const result = await sendJson<{ data: Ticket }>("PATCH", `${TICKETS_PATH}/${encodeURIComponent(ticket.id)}`, { status: nextStatus });
    setBusy(false);
    if (!result.ok) {
      setError(failureMessage(result, t, t(`${NS}.text_status_failed`, "The status could not be changed.")));
      setNextStatus(ticket.status);
      return;
    }
    onChanged(result.body.data);
  };

  const notRecorded = t(`${NS}.text_not_recorded`, "Not recorded");
  const overdue = !isClosedStatus(ticket.status) && slaMinutesLeft(ticket, nowMs) < 0;
  const statusName = optionLabel(statuses, ticket.status, "status", t);
  const foot: FootStatusValue = error
    ? { tone: "failed", text: error }
    : closed
      ? { tone: "block", text: t(`${NS}.text_reply_closed`, "This ticket is closed.") }
      : busy
        ? { tone: "loading", text: t(`${NS}.text_sending`, "Sending…") }
        : isClosedStatus(ticket.status)
          ? { tone: "warn", text: t(`${NS}.text_resolved_note`, "This ticket is resolved. Replying keeps the thread open for follow-up.") }
          : !reply.trim()
            ? { tone: "idle", text: t(`${NS}.text_foot_reply_idle`, "Type a reply to add it to the conversation.") }
            : canManage && internal
              ? { tone: "ready", text: t(`${NS}.text_foot_internal`, "Sent as an internal note: only the helpdesk team sees it.") }
              : { tone: "ready", text: t(`${NS}.text_foot_reply_ready`, "Your reply is added to the conversation on {reference}.", { reference: ticket.reference }) };

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="helpdesk-ticket-title" busy={busy}>
      <DialogFrame
        as="div"
        titleId="helpdesk-ticket-title"
        title={ticket.subject}
        subtitle={t(`${NS}.text_ticket_subtitle`, "{reference} · raised {date}", { reference: ticket.reference, date: formatDateTime(ticket.createdAt, locale) })}
        icon={LifeBuoy}
        hue={4}
        headerExtra={<Pill tone={isClosedStatus(ticket.status) ? "ok" : overdue ? "danger" : "info"}>{statusName}</Pill>}
        onClose={onClose}
        closeLabel={t(`${NS}.text_close`, "Close")}
        closeDisabled={busy}
        status={foot}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_close`, "Close")}</DialogButton>
            <DialogButton type="submit" form={REPLY_FORM_ID} variant="primary" icon={Send} busy={busy} disabled={closed || !reply.trim()}>
              {busy ? t(`${NS}.text_sending`, "Sending…") : t(`${NS}.text_send_reply`, "Send reply")}
            </DialogButton>
          </>
        )}
      >
        <DialogBody>
          <DialogSection id="helpdesk-ticket-facts" icon={Info} hue={4} title={t(`${NS}.text_ticket_facts`, "Ticket")}>
            <FactList items={[
              { id: "raised-by", label: t(`${NS}.text_raised_by`, "Raised by"), value: ticket.raisedBy.name || notRecorded, tone: ticket.raisedBy.name ? undefined : "muted" },
              { id: "department", label: t(`${NS}.text_department`, "Department"), value: ticket.raisedBy.departmentName ?? ticket.raisedBy.department ?? notRecorded, tone: ticket.raisedBy.departmentName ?? ticket.raisedBy.department ? undefined : "muted" },
              { id: "category", label: t(`${NS}.text_category`, "Category"), value: optionLabel(categories, ticket.category, "category", t) },
              { id: "priority", label: t(`${NS}.text_priority`, "Priority"), value: priorityLabel(ticket.priority, t) },
              { id: "assignee", label: t(`${NS}.text_assigned_to`, "Assigned to"), value: ticket.assignee.name ?? t(`${NS}.text_unassigned`, "Unassigned") },
              { id: "sla", label: t(`${NS}.text_sla_status`, "SLA"), value: slaLabel(ticket, nowMs, t), tone: overdue ? "danger" : undefined },
              { id: "status", label: t(`${NS}.text_status`, "Status"), value: statusName },
              { id: "raised-on", label: t(`${NS}.text_raised_on`, "Raised on"), value: formatDateTime(ticket.createdAt, locale) },
            ]} />
          </DialogSection>
          {ticket.description ? (
            <DialogSection id="helpdesk-ticket-request" icon={FileText} hue={4} title={t(`${NS}.text_request_heading`, "Request")}>
              <p className={styles.request}>{ticket.description}</p>
            </DialogSection>
          ) : null}
          {canManage && (
            <DialogSection id="helpdesk-ticket-status" icon={SlidersHorizontal} hue={4} title={t(`${NS}.text_change_status`, "Change status")}>
              <div className={styles.statusRow}>
                <FilledField as="select" compact id="helpdesk-status" className={styles.statusField} label={t(`${NS}.text_change_status`, "Change status")} value={nextStatus} onChange={(event) => setNextStatus(event.target.value)} disabled={busy}>
                  {statuses.map((option) => <option key={option.value} value={option.value}>{optionLabel(statuses, option.value, "status", t)}</option>)}
                </FilledField>
                <DialogButton onClick={() => void changeStatus()} disabled={busy || nextStatus === ticket.status}>{t(`${NS}.text_apply`, "Apply")}</DialogButton>
              </div>
            </DialogSection>
          )}
          <DialogSection id="helpdesk-ticket-thread" icon={MessagesSquare} hue={4} grow title={t(`${NS}.text_thread`, "Conversation")}>
            <div className={styles.thread} aria-live="polite">
              {thread.status === "loading" && <SkeletonStack shapes={["card", "card"]} label={t(`${NS}.text_thread_loading`, "Loading the conversation…")} />}
              {thread.status === "error" && <InlineError message={thread.message} action={<DialogButton variant="ghost" onClick={() => { setThread({ status: "loading" }); void load(); }}>{t(`${NS}.text_retry`, "Try again")}</DialogButton>} />}
              {thread.status === "ready" && thread.messages.length === 0 && <EmptyState icon={MessagesSquare} hue={4} title={t(`${NS}.text_thread_empty`, "No messages on this ticket yet.")} />}
              {thread.status === "ready" && thread.messages.map((message) => (
                <article key={message.id} className={styles.bubble} data-internal={message.internal || undefined} data-role={message.authorRole}>
                  <header className={styles.bubbleHead}>
                    <strong>{message.authorName || (message.authorRole === "agent" ? t(`${NS}.text_role_agent`, "Helpdesk") : t(`${NS}.text_role_requester`, "Requester"))}</strong>
                    <span>{message.internal ? <Pill tone="warn">{t(`${NS}.text_internal`, "Internal note")}</Pill> : null}{formatDateTime(message.at, locale)}</span>
                  </header>
                  <p>{message.text}</p>
                </article>
              ))}
            </div>
            <form id={REPLY_FORM_ID} className={styles.reply} onSubmit={sendReply} noValidate>
              <FilledField as="textarea" id="helpdesk-reply" rows={3} label={t(`${NS}.text_reply_label`, "Reply")} value={reply} maxLength={REPLY_MAX} onChange={(event) => setReply(event.target.value)} disabled={busy || closed}
                hint={closed ? t(`${NS}.text_reply_closed`, "This ticket is closed.") : t(`${NS}.text_reply_count`, "Type a message or resolution notes · {count}/{max}", { count: reply.length, max: REPLY_MAX })} />
              {canManage && (
                <label className={styles.check}>
                  <input type="checkbox" checked={internal} onChange={(event) => setInternal(event.target.checked)} disabled={busy || closed} />
                  {t(`${NS}.text_internal`, "Internal note")}
                </label>
              )}
            </form>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
