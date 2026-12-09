"use client";

import { BookOpen, CalendarClock, ExternalLink, FileText, Search, Users } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, DialogSection, EmptyState, FactList, InlineError, Meter, Pill, SkeletonStack, StatTiles, Timeline, type TimelineEntry } from "@/components/ui/dialog-kit";
import { COMMENT_MAX, POLICY_NS as NS, STATUS_KEYS, STATUS_TONE, coverage, groupByStatus, highlightParts, type PolicyRow } from "./policy-handbook";
import styles from "./PolicyHandbookModal.module.css";

type Translate = (key: string, fallback: string, params?: Record<string, string | number>) => string;
type ListState = { status: "loading" } | { status: "ready"; rows: PolicyRow[] } | { status: "error"; message: string };

function Highlight({ text, query }: { text: string; query: string }) {
  return <>{highlightParts(text, query).map((part, index) => (part.hit ? <mark key={index} className={styles.mark}>{part.text}</mark> : <span key={index}>{part.text}</span>))}</>;
}

/** Table of contents: search, then the policies grouped by what needs the reader first. */
export function PolicyContents({ state, rows, filtered, query, setQuery, selectedId, onSelect, onRetry, t }: {
  state: ListState;
  rows: readonly PolicyRow[];
  filtered: readonly PolicyRow[];
  query: string;
  setQuery: (value: string) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRetry: () => void;
  t: Translate;
}) {
  const status = (row: PolicyRow) => t(`${NS}.${STATUS_KEYS[row.status][0]}`, STATUS_KEYS[row.status][1]);
  return (
    <nav className={styles.rail} aria-label={t(`${NS}.text_list`, "Policies")}>
      <FilledField compact type="search" id="policy-handbook-search" value={query} onChange={(event) => setQuery(event.target.value)}
        label={t(`${NS}.text_search`, "Search policies")} endAdornment={<Search size={16} aria-hidden="true" />} />
      {state.status === "ready" && rows.length > 0 && (
        <p className={styles.railCount} role="status">{t(`${NS}.text_result_count`, "{shown} of {total} policies", { shown: filtered.length, total: rows.length })}</p>
      )}
      <div className={styles.railScroll}>
        {state.status === "loading" && <SkeletonStack shapes={["line", "card", "card", "card"]} label={t(`${NS}.text_loading`, "Loading policies…")} />}
        {state.status === "error" && <InlineError message={state.message} action={<button type="button" className={styles.linkButton} onClick={onRetry}>{t(`${NS}.text_retry`, "Try again")}</button>} />}
        {state.status === "ready" && filtered.length === 0 && (
          <p className={styles.note}>{rows.length === 0 ? t(`${NS}.text_empty`, "No policies have been published yet.") : t(`${NS}.text_no_match`, "No policy matches your search.")}</p>
        )}
        {groupByStatus(filtered).map((group) => (
          <section key={group.status} className={styles.group} aria-labelledby={`policy-group-${group.status}`}>
            <h3 id={`policy-group-${group.status}`} className={styles.groupHead}>
              <span>{t(`${NS}.${STATUS_KEYS[group.status][0]}`, STATUS_KEYS[group.status][1])}</span>
              <span className={styles.groupCount}>{group.rows.length}</span>
            </h3>
            <ul className={styles.items}>
              {group.rows.map((row) => (
                <li key={row.id}>
                  <button type="button" className={styles.item} data-tone={STATUS_TONE[row.status]} data-on={row.id === selectedId || undefined}
                    aria-current={row.id === selectedId ? "true" : undefined} onClick={() => onSelect(row.id)} title={`${row.policy} · ${status(row)}`}>
                    <span className={styles.itemTitle}><Highlight text={row.policy} query={query} /></span>
                    <span className={styles.itemMeta}>
                      <Highlight text={row.policy_code} query={query} />
                      {row.policy_version ? ` · ${t(`${NS}.text_version_short`, "v{version}", { version: row.policy_version })}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  );
}

/** The selected policy: figures, timeline, the document and (when still open) the acknowledgement comment. */
export function PolicyDetail({ selected, loading, comment, setComment, busy, date, t, locale }: {
  selected: PolicyRow | null;
  loading: boolean;
  comment: string;
  setComment: (value: string) => void;
  busy: boolean;
  date: (iso: string | null) => string;
  t: Translate;
  locale: string;
}) {
  if (!selected) {
    if (loading) return <div className={styles.detail}><SkeletonStack shapes={["title", "card", "block", "block"]} label={t(`${NS}.text_loading`, "Loading policies…")} /></div>;
    return <div className={styles.detail}><EmptyState icon={BookOpen} title={t(`${NS}.text_pick`, "Choose a policy to see its details.")} body={t(`${NS}.text_pick_body`, "The contents on the left list every published policy, the ones waiting for you first.")} /></div>;
  }
  const n = new Intl.NumberFormat(locale);
  const pct = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const share = coverage(selected);
  const timeline: TimelineEntry[] = [
    { id: "published", title: t(`${NS}.text_published`, "Published"), meta: date(selected.published_from), state: selected.published_from ? "done" : "pending" },
    { id: "due", title: t(`${NS}.text_due`, "Acknowledge by"), meta: date(selected.due_on), state: selected.acknowledged_on ? "done" : selected.status === "overdue" ? "rejected" : "current" },
    { id: "you", title: t(`${NS}.text_your_ack`, "Your acknowledgement"), meta: selected.acknowledged_on ? date(selected.acknowledged_on) : t(`${NS}.text_status_pending`, "Awaiting your acknowledgement"), state: selected.acknowledged_on ? "done" : "pending" },
  ];
  return (
    <article className={styles.detail} aria-live="polite" aria-labelledby="policy-handbook-detail-title">
      <div className={styles.detailHead}>
        <h3 id="policy-handbook-detail-title" className={styles.detailTitle}>{selected.policy}</h3>
        <Pill tone={STATUS_TONE[selected.status]}>{t(`${NS}.${STATUS_KEYS[selected.status][0]}`, STATUS_KEYS[selected.status][1])}</Pill>
      </div>
      <StatTiles items={[
        { id: "version", label: t(`${NS}.text_version`, "Version"), value: selected.policy_version ?? t("common.not_available", "Not available"), icon: FileText },
        { id: "published", label: t(`${NS}.text_published`, "Published"), value: date(selected.published_from), icon: CalendarClock },
        { id: "due", label: t(`${NS}.text_due`, "Acknowledge by"), value: date(selected.due_on), icon: CalendarClock, tone: selected.status === "overdue" ? "danger" : undefined },
        { id: "coverage", label: t(`${NS}.text_coverage`, "Acknowledged"), value: t(`${NS}.text_coverage_value`, "{done} of {total}", { done: n.format(selected.acknowledged_count), total: n.format(selected.audience_count) }), icon: Users },
      ]} />
      <div className={styles.twoCol}>
        <DialogSection id="policy-handbook-coverage" icon={Users} tone="info" title={t(`${NS}.text_coverage_heading`, "Audience coverage")}>
          <Meter value={share} label={t(`${NS}.text_coverage_heading`, "Audience coverage")} valueText={pct.format(share)} tone={share >= 1 ? "ok" : undefined} />
          <FactList items={[
            { id: "audience", label: t(`${NS}.text_audience`, "Audience"), value: selected.audience },
            { id: "code", label: t(`${NS}.text_code`, "Code"), value: selected.policy_code },
            { id: "share", label: t(`${NS}.text_coverage`, "Acknowledged"), value: pct.format(share) },
          ]} />
        </DialogSection>
        <DialogSection id="policy-handbook-timeline" icon={CalendarClock} tone="info" title={t(`${NS}.text_timeline`, "Timeline")}>
          <Timeline label={t(`${NS}.text_timeline`, "Timeline")} items={timeline} />
        </DialogSection>
      </div>
      <a className={styles.docCard} href={`/api/v1/documents/${encodeURIComponent(selected.id)}/download`} target="_blank" rel="noopener noreferrer">
        <span className={styles.docIcon} aria-hidden="true"><FileText size={22} /></span>
        <span className={styles.docText}>
          <span className={styles.docTitle}>{t(`${NS}.text_open_document`, "Open policy document")}</span>
          <span className={styles.docHint}>{t(`${NS}.text_open_hint`, "Opens in a new tab. Read it in full before you acknowledge.")}</span>
        </span>
        <ExternalLink size={18} aria-hidden="true" />
      </a>
      {selected.acknowledged_on ? (
        <Callout tone="ok">{t(`${NS}.text_you_acknowledged`, "You acknowledged this policy on {date}.", { date: date(selected.acknowledged_on) })}</Callout>
      ) : (
        <DialogSection id="policy-handbook-ack" icon={FileText} tone="warn" grow title={t(`${NS}.text_ack_heading`, "Your acknowledgement")}>
          <FilledField as="textarea" id="policy-handbook-comment" className={styles.comment} value={comment} maxLength={COMMENT_MAX} rows={3} disabled={busy}
            onChange={(event) => setComment(event.target.value)} label={t(`${NS}.text_comment`, "Comment (optional)")}
            hint={t(`${NS}.text_comment_count`, "{count}/{max}", { count: comment.length, max: COMMENT_MAX })} />
        </DialogSection>
      )}
    </article>
  );
}
