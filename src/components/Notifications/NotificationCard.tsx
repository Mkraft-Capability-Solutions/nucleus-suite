"use client";

import { useState } from "react";
import CheckCircle from "@mui/icons-material/CheckCircleOutline";
import Snooze from "@mui/icons-material/SnoozeOutlined";
import Archive from "@mui/icons-material/ArchiveOutlined";
import Domain from "@mui/icons-material/DomainOutlined";
import { AlertTriangle, CheckCircle2, Info, OctagonAlert, type LucideIcon } from "lucide-react";
import { openAlert } from "@/components/Workspace/useComplianceAlerts";
import { SNOOZE_MS, VISA_CATEGORIES, approvalMenu, countdown, daysLeft, isPinned, toneOf, type CardTone, type FeedItem } from "./model";
import { useTranslation } from "@/context/I18nContext";
import { NS } from "./i18n";
import type { useNotificationFeed } from "./useNotificationFeed";
import ApprovalDecision from "./ApprovalDecision";
import styles from "./NotificationDrawer.module.css";
import iconSize from "@/styles/icon-size.module.css";

/**
 * One notification card: title, entity pill, countdown tag for expiries, the item's main actions, and
 * hover/focus quick controls (mark as read or acknowledge via the API; snooze 2 h and archive on this device).
 */

type Feed = ReturnType<typeof useNotificationFeed>;

const SNOOZE_HOURS = SNOOZE_MS / 3_600_000;

const CATEGORY_KEYS = {
  VISA_EXPIRY: "category_VISA_EXPIRY",
  WORK_PERMIT_EXPIRY: "category_WORK_PERMIT_EXPIRY",
  EXPAT_COMPLIANCE: "category_EXPAT_COMPLIANCE",
  DOCUMENT_EXPIRY: "category_DOCUMENT_EXPIRY",
  CUSTOM_DATE_ALERT: "category_CUSTOM_DATE_ALERT",
} as const;

const TONE_CLASS: Record<CardTone, string> = {
  critical: styles.toneCritical ?? "",
  warning: styles.toneWarning ?? "",
  success: styles.toneSuccess ?? "",
  info: styles.toneInfo ?? "",
};

const TONE_ICON: Record<CardTone, LucideIcon> = { critical: OctagonAlert, warning: AlertTriangle, success: CheckCircle2, info: Info };

/** The card is about to leave the list: keep keyboard focus inside the drawer by moving it to the list. */
function focusList(from: HTMLElement) {
  from.closest<HTMLElement>('[role="tabpanel"]')?.focus();
}

export default function NotificationCard({ item, pinned, today, feed, onNavigate, announce }: {
  item: FeedItem; pinned: boolean; today: string; feed: Feed; onNavigate: () => void; announce: (text: string) => void;
}) {
  const { t: translate, locale } = useTranslation();
  const t = (key: string, params?: Record<string, string | number>) => translate(NS, key, params);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  /** Run a server action; the result is shown on the card (and announced) whether it worked or not. */
  const run = async (work: () => Promise<{ ok: boolean; message: string | null; network: boolean }>, done: string) => {
    setBusy(true);
    setFeedback(null);
    const result = await work();
    setBusy(false);
    const text = result.ok ? done : result.network ? t("action_network") : result.message || t("action_failed");
    setFeedback({ ok: result.ok, text });
    announce(text);
  };

  const toneKey = toneOf(item);
  const tone = TONE_CLASS[toneKey];
  const ToneIcon = TONE_ICON[toneKey];
  const menu = item.kind === "approval" ? approvalMenu(item.approval) : null;
  const openRecord = menu ? () => { window.dispatchEvent(new CustomEvent("nucleus:navigate_tab", { detail: menu })); onNavigate(); } : null;
  const when = item.createdAt ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.createdAt)) : null;

  const countdownTag = () => {
    if (item.kind !== "alert") return null;
    const c = countdown(daysLeft(item.alert, today));
    const text = c.kind === "expires"
      ? t("countdown_expires", { days: c.days })
      : c.kind === "today" ? t("countdown_today") : t("countdown_expired", { days: c.days });
    return <span className={`${styles.tag} ${c.kind === "expires" ? "" : styles.tagOverdue}`}>{text}</span>;
  };

  const openProfile = () => { if (item.kind === "alert") { openAlert(item.alert); onNavigate(); } };

  return (
    <article className={`${styles.card} ${tone} ${item.read ? "" : styles.unread}`} aria-label={item.title}>
      <div className={styles.cardTop}>
        <span className={styles.toneIcon} aria-hidden="true"><ToneIcon size={16} /></span>
        <span className={styles.kind}>
          {item.kind === "alert"
            ? t("kind_alert", { severity: translate(`${NS}.severity_${item.alert.severity}`, item.alert.severity), category: t(CATEGORY_KEYS[item.alert.category]) })
            : item.kind === "approval" ? item.approval.feature : t("kind_notification")}
        </span>
        {countdownTag()}
      </div>

      <h4 className={styles.cardTitle}>{item.title}</h4>
      {item.kind === "alert" && <p className={styles.cardBody}>{item.alert.status === "ACKNOWLEDGED" ? t("owner_acknowledged", { name: item.alert.employeeName }) : item.alert.employeeName}</p>}
      {item.kind === "notification" && item.body && <p className={styles.cardBody}>{item.body}</p>}

      <div className={styles.metaRow}>
        {item.entityName && (
          <span className={styles.entityPill} title={t("entity_label", { name: item.entityName })}>
            <Domain className={iconSize.s14} aria-hidden="true" />
            <span className={styles.entityName}>{item.entityName}</span>
          </span>
        )}
        {when && item.createdAt && <time className={styles.meta} dateTime={item.createdAt}>{when}</time>}
        {!pinned && !isPinned(item) && (
          <div className={styles.quick} role="group" aria-label={t("quick_label")}>
            {item.kind === "notification" && !item.read && (
              <button type="button" className={styles.quickBtn} disabled={busy} aria-label={t("quick_mark_read")} title={t("quick_mark_read")} onClick={() => void run(() => feed.markRead(item.id), t("announce_read"))}>
                <CheckCircle className={iconSize.s18} />
              </button>
            )}
            <button type="button" className={styles.quickBtn} aria-label={t("quick_snooze", { hours: SNOOZE_HOURS })} title={t("quick_snooze", { hours: SNOOZE_HOURS })} onClick={(event) => { focusList(event.currentTarget); feed.snooze(item); announce(t("announce_snoozed", { hours: SNOOZE_HOURS })); }}>
              <Snooze className={iconSize.s18} />
            </button>
            <button type="button" className={styles.quickBtn} aria-label={t("quick_archive")} title={t("quick_archive")} onClick={(event) => { focusList(event.currentTarget); feed.archive(item); announce(t("announce_archived")); }}>
              <Archive className={iconSize.s18} />
            </button>
          </div>
        )}
      </div>

      {item.kind === "approval" && <ApprovalDecision approval={item.approval} feed={feed} announce={announce} onOpen={openRecord} />}
      {item.kind === "alert" && (
        <div className={styles.actions}>
          {VISA_CATEGORIES.has(item.alert.category) && (
            <button data-intent="primary" type="button" className={`${styles.actionBtn} ${styles.actionPrimary}`} onClick={openProfile} title={t("remind_hint")}>
              {t("action_remind")}
            </button>
          )}
          {item.alert.category === "DOCUMENT_EXPIRY" && (
            <button data-intent="primary" type="button" className={`${styles.actionBtn} ${styles.actionPrimary}`} onClick={openProfile} title={t("preview_hint")}>
              {t("action_preview_document")}
            </button>
          )}
          {!VISA_CATEGORIES.has(item.alert.category) && item.alert.category !== "DOCUMENT_EXPIRY" && (
            <button type="button" className={styles.actionBtn} onClick={openProfile}>{t("action_open_profile")}</button>
          )}
          {item.alert.status === "ACTIVE" && (
            <button type="button" className={styles.actionBtn} disabled={busy} onClick={() => void run(() => feed.acknowledge(item.alert), t("announce_acknowledged"))}>
              {t("action_acknowledge")}
            </button>
          )}
        </div>
      )}
      {openRecord && (
        <button type="button" className={styles.linkBtn} onClick={openRecord}>{t("action_open")}</button>
      )}
      {feedback && <p className={`${styles.feedback} ${feedback.ok ? styles.feedbackOk : styles.feedbackError}`} role={feedback.ok ? "status" : "alert"}>{feedback.text}</p>}

    </article>
  );
}
