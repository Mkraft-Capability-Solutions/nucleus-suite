"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, CheckCircle2 } from "lucide-react";
import { DialogButton, DialogFrame, KitDialog, Pill, type FootStatusValue } from "@/components/ui/dialog-kit";
import { useTranslation } from "@/context/I18nContext";
import { userErrorMessage } from "@/lib/errors/user-message";
import { PolicyContents, PolicyDetail } from "./PolicyHandbookParts";
import { POLICY_NS as NS, groupByStatus, matchesQuery, type PolicyRow } from "./policy-handbook";
import styles from "./PolicyHandbookModal.module.css";

/**
 * Policy handbook (kit "viewer"): the tenant's published policy versions from GET /api/v1/policy-acknowledgements,
 * with the viewer's own acknowledgement state. A searchable table of contents (waiting policies first) sits beside
 * the selected policy; the footer says what acknowledging records. Acknowledging calls
 * POST /api/v1/policy-acknowledgements/{id}/acknowledge with one Idempotency-Key per policy and comment (reused on
 * retry); the row changes only after the server records it. The document opens through the document download route.
 */

type State = { status: "loading" } | { status: "ready"; rows: PolicyRow[] } | { status: "error"; message: string };
type Translate = (key: string, fallback: string, params?: Record<string, string | number>) => string;

export default function PolicyHandbookModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { t: rawT, locale } = useTranslation();
  const t = rawT as unknown as Translate;
  const [state, setState] = useState<State>({ status: "loading" });
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const submitKey = useRef<{ for: string; key: string } | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/v1/policy-acknowledgements", { signal, cache: "no-store" });
      const payload = (await response.json().catch(() => null)) as { data?: PolicyRow[]; error?: { message?: string } } | null;
      if (!response.ok || !Array.isArray(payload?.data)) throw new Error(payload?.error?.message || t(`${NS}.text_load_failed`, "Policies could not be loaded."));
      const rows = payload.data;
      setState({ status: "ready", rows });
      // Open on the policy that needs the reader first.
      setSelectedId((current) => current ?? groupByStatus(rows)[0]?.rows[0]?.id ?? null);
    } catch (error) {
      if (!signal?.aborted) setState({ status: "error", message: userErrorMessage(error) });
    }
  }, [t]);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [isOpen, load]);

  const rows = useMemo(() => (state.status === "ready" ? state.rows : []), [state]);
  const filtered = useMemo(() => rows.filter((row) => matchesQuery(row, query)), [rows, query]);
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const waiting = rows.filter((row) => !row.acknowledged_on && (row.status === "pending_acknowledgement" || row.status === "overdue")).length;
  const date = (iso: string | null) => (iso ? new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium" }).format(new Date(iso)) : t("common.not_available", "Not available"));

  const acknowledge = async () => {
    if (!selected || busy || selected.acknowledged_on) return;
    const body = comment.trim() ? { comment: comment.trim() } : {};
    const fingerprint = `${selected.id}|${JSON.stringify(body)}`;
    if (submitKey.current?.for !== fingerprint) submitKey.current = { for: fingerprint, key: crypto.randomUUID() };
    setBusy(true);
    setNotice(null);
    const response = await fetch(`/api/v1/policy-acknowledgements/${encodeURIComponent(selected.id)}/acknowledge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": submitKey.current.key },
      body: JSON.stringify(body),
    }).catch(() => null);
    const payload = response ? ((await response.json().catch(() => null)) as { error?: { message?: string } } | null) : null;
    setBusy(false);
    if (!response?.ok) {
      setNotice({ tone: "error", text: payload?.error?.message || t(`${NS}.text_ack_failed`, "Your acknowledgement could not be recorded. Try again.") });
      return;
    }
    submitKey.current = null;
    setComment("");
    setNotice({ tone: "ok", text: t(`${NS}.text_ack_done`, "Acknowledgement recorded for {policy}.", { policy: selected.policy }) });
    await load();
  };

  const select = (id: string) => {
    setSelectedId(id);
    setNotice(null);
  };

  const status: FootStatusValue = busy
    ? { tone: "loading", text: t(`${NS}.text_acknowledging`, "Recording…") }
    : notice ? { tone: notice.tone === "ok" ? "ready" : "failed", text: notice.text }
      : !selected ? { tone: "idle", text: t(`${NS}.text_pick`, "Choose a policy to see its details.") }
        : selected.acknowledged_on ? { tone: "ready", icon: CheckCircle2, text: t(`${NS}.text_you_acknowledged`, "You acknowledged this policy on {date}.", { date: date(selected.acknowledged_on) }) }
          : { tone: selected.status === "overdue" ? "warn" : "idle", text: t(`${NS}.text_foot_ack`, "Acknowledging records that you have read {policy} today{comment, select, yes {, with your comment} other {}}, against your name.", { policy: selected.policy, comment: comment.trim() ? "yes" : "no" }) };

  return (
    <KitDialog archetype="viewer" open={isOpen} onClose={onClose} labelledBy="policy-handbook-title" busy={busy}>
      <DialogFrame as="div" titleId="policy-handbook-title" icon={BookOpen} tone="info"
        title={t(`${NS}.text_title`, "Policy handbook")}
        subtitle={t(`${NS}.text_subtitle`, "Published company policies and your acknowledgement status.")}
        headerExtra={state.status === "ready" && rows.length > 0
          ? <Pill tone={waiting > 0 ? "warn" : "ok"}>{waiting > 0 ? t(`${NS}.text_waiting_count`, "{count, plural, one {# policy waits for you} other {# policies wait for you}}", { count: waiting }) : t(`${NS}.text_all_done`, "All acknowledged")}</Pill>
          : null}
        onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")} closeDisabled={busy}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_close`, "Close")}</DialogButton>
            {selected && !selected.acknowledged_on && (
              <DialogButton variant="primary" intent="success" icon={CheckCircle2} busy={busy} onClick={() => void acknowledge()}>
                {t(`${NS}.text_acknowledge`, "I have read and acknowledge this policy")}
              </DialogButton>
            )}
          </>
        )}>
        <div className={styles.viewer}>
          <PolicyContents state={state} rows={rows} filtered={filtered} query={query} setQuery={setQuery} selectedId={selectedId} onSelect={select}
            onRetry={() => { setState({ status: "loading" }); void load(); }} t={t} />
          <PolicyDetail selected={selected} loading={state.status === "loading"} comment={comment} setComment={setComment} busy={busy} date={date} t={t} locale={locale || "en"} />
        </div>
      </DialogFrame>
    </KitDialog>
  );
}
