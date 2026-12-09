"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import Close from "@mui/icons-material/CloseRounded";
import Refresh from "@mui/icons-material/RefreshRounded";
import { useFocusTrap } from "@/components/AI/useFocusTrap";
import { NOTIFICATION_TABS, buildDigest, localIsoDate, matchesTab, isHidden, viewFor, type DigestFilter, type FeedItem, type NotificationTab } from "./model";
import { useDrawerT } from "./i18n";
import type { useNotificationFeed } from "./useNotificationFeed";
import NotificationCard from "./NotificationCard";
import NotificationDigest from "./NotificationDigest";
import styles from "./NotificationDrawer.module.css";
import iconSize from "@/styles/icon-size.module.css";

/**
 * Notification centre: a right-hand slide-over on a solid token surface over a softly blurred page
 * backdrop. Focus is trapped while open, Esc or the backdrop closes it, and focus returns to the bell.
 */

type Feed = ReturnType<typeof useNotificationFeed>;

/** How long the drawer's result bar stays visible. */
const STATUS_VISIBLE_MS = 5000;

const TAB_LABELS: Record<NotificationTab, [string, string]> = {
  all: ["tab_all", "All"],
  critical: ["tab_critical", "Critical"],
  approvals: ["tab_approvals", "Approvals"],
  compliance: ["tab_compliance", "Compliance"],
  mentions: ["tab_mentions", "Mentions"],
};
const GROUP_LABELS = { today: ["group_today", "Today"], yesterday: ["group_yesterday", "Yesterday"], week: ["group_week", "Earlier this week"], older: ["group_older", "Older"] } as const;

export default function NotificationDrawer({ feed, onClose }: { feed: Feed; onClose: () => void }) {
  const { t } = useDrawerT();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const tabRefs = useRef<Partial<Record<NotificationTab, HTMLButtonElement | null>>>({});
  const [tab, setTab] = useState<NotificationTab>("all");
  const [digest, setDigest] = useState<DigestFilter | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const titleId = useId();
  const panelId = useId();
  const now = useMemo(() => new Date(feed.nowMs), [feed.nowMs]);
  const today = localIsoDate(now);

  useFocusTrap(panelRef, true);

  // The last result stays visible for a moment, then the bar clears (the live region keeps the announcement).
  useEffect(() => {
    if (!announcement) return;
    const timer = window.setTimeout(() => setAnnouncement(""), STATUS_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [announcement]);

  const onCloseRef = useRef(onClose);
  useEffect(() => { onCloseRef.current = onClose; }, [onClose]);

  // Mount only: focus the close button, close on Esc, keep the page behind from scrolling.
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); onCloseRef.current(); } };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = previous; };
  }, []);

  const view = viewFor(feed.items, { tab, digest, prefs: feed.prefs, now });
  const lines = buildDigest(feed.items, feed.prefs, now);
  const tabCount = (id: NotificationTab) => feed.items.filter((item) => matchesTab(item, id) && !isHidden(item, feed.prefs, feed.nowMs)).length;

  const statuses = Object.values(feed.status);
  const loading = statuses.every((s) => s === "loading") || (view.total === 0 && statuses.some((s) => s === "loading"));
  const failed = statuses.some((s) => s === "error");

  const onTabKey = (event: ReactKeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const edge = event.key === "Home" ? 0 : event.key === "End" ? NOTIFICATION_TABS.length - 1 : null;
    if (!delta && edge === null) return;
    event.preventDefault();
    const rtl = typeof document !== "undefined" && document.documentElement.dir === "rtl";
    const next = edge ?? (index + (rtl ? -delta : delta) + NOTIFICATION_TABS.length) % NOTIFICATION_TABS.length;
    const id = NOTIFICATION_TABS[next];
    if (!id) return;
    setTab(id);
    tabRefs.current[id]?.focus();
  };

  const renderCard = (item: FeedItem, pinned: boolean) => (
    <li key={item.key}>
      <NotificationCard item={item} pinned={pinned} today={today} feed={feed} onNavigate={onClose} announce={setAnnouncement} />
    </li>
  );

  if (typeof document === "undefined") return null;
  return createPortal(
    <div className={styles.root}>
      <div className={styles.backdrop} onClick={onClose} aria-hidden="true" />
      <div ref={panelRef} className={styles.panel} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <header className={styles.header}>
          <h2 id={titleId} className={styles.title}>{t("title", "Notifications")}</h2>
          <div className={styles.headerActions}>
            <button type="button" className={styles.iconBtn} onClick={feed.refresh} aria-label={t("refresh", "Refresh")} title={t("refresh", "Refresh")}>
              <Refresh className={iconSize.s20} />
            </button>
            <button ref={closeRef} type="button" className={styles.iconBtn} onClick={onClose} aria-label={t("close", "Close notifications")} title={t("close", "Close notifications")}>
              <Close className={iconSize.s20} />
            </button>
          </div>
        </header>

        <NotificationDigest lines={lines} active={digest} onSelect={(filter) => { setDigest(filter); setTab("all"); }} />

        <div className={styles.tabs} role="tablist" aria-label={t("tabs_label", "Filter notifications")}>
          {NOTIFICATION_TABS.map((id, index) => {
            const count = tabCount(id);
            const [key, fallback] = TAB_LABELS[id];
            return (
              <button
                key={id}
                ref={(el) => { tabRefs.current[id] = el; }}
                type="button"
                role="tab"
                id={`${panelId}-${id}`}
                aria-selected={tab === id}
                aria-controls={panelId}
                tabIndex={tab === id ? 0 : -1}
                className={`${styles.tab} ${tab === id ? styles.tabActive : ""}`}
                onClick={() => setTab(id)}
                onKeyDown={(event) => onTabKey(event, index)}
              >
                <span className={styles.tabLabel} title={t(key, fallback)}>{t(key, fallback)}</span>
                {count > 0 && <span className={`${styles.tabCount} ${id === "critical" ? styles.tabCountCritical : ""}`}>{count}</span>}
              </button>
            );
          })}
        </div>

        <div id={panelId} role="tabpanel" aria-labelledby={`${panelId}-${tab}`} className={styles.list} tabIndex={-1}>
          {failed && (
            <div className={styles.notice} role="alert">
              <span>{t("error_source", "Some notifications could not be loaded.")}</span>
              <button type="button" className={styles.linkBtn} onClick={feed.refresh}>{t("retry", "Try again")}</button>
            </div>
          )}
          {loading && (
            <div className={styles.skeletons} role="status" aria-label={t("loading", "Loading notifications…")}>
              <span className={styles.skeleton} /><span className={styles.skeleton} /><span className={styles.skeleton} />
            </div>
          )}
          {!loading && view.total === 0 && (
            <p className={styles.empty}>{tab === "all" && !digest ? t("empty", "You are all caught up.") : t("empty_tab", "Nothing here right now.")}</p>
          )}
          {view.pinned.length > 0 && (
            <section className={styles.section} aria-labelledby={`${panelId}-pinned`}>
              <h3 id={`${panelId}-pinned`} className={styles.sectionTitle}>{t("pinned", "Pinned until resolved")}</h3>
              <ul className={styles.cards}>{view.pinned.map((item) => renderCard(item, true))}</ul>
            </section>
          )}
          {view.groups.map(({ group, items }) => (
            <section key={group} className={styles.section} aria-labelledby={`${panelId}-${group}`}>
              <h3 id={`${panelId}-${group}`} className={styles.sectionTitle}>{t(GROUP_LABELS[group][0], GROUP_LABELS[group][1])}</h3>
              <ul className={styles.cards}>{items.map((item) => renderCard(item, false))}</ul>
            </section>
          ))}
        </div>

        <footer className={styles.footer}>{t("local_note", "Snooze and archive are saved on this device only.")}</footer>
        <div className={announcement ? styles.statusBar : styles.srOnly} aria-live="polite" role="status">{announcement}</div>
      </div>
    </div>,
    document.body,
  );
}
