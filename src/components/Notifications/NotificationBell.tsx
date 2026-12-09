"use client";

import { useRef, useState } from "react";
import Bell from "@mui/icons-material/NotificationsOutlined";
import { bellCounts } from "./model";
import { useDrawerT } from "./i18n";
import { useNotificationFeed } from "./useNotificationFeed";
import NotificationDrawer from "./NotificationDrawer";
import styles from "./NotificationBell.module.css";
import iconSize from "@/styles/icon-size.module.css";

/**
 * Header bell: unread count (notifications + active compliance alerts + approvals waiting on the caller)
 * in one counter, coloured red while any critical warning is active. A soft crimson pulse runs while any critical warning is active; a calm
 * cyan dot marks routine updates. Opens the notification centre drawer.
 */

const BADGE_MAX = 99;

export function NotificationBell({ buttonClassName }: { buttonClassName?: string }) {
  const { t } = useDrawerT();
  const feed = useNotificationFeed();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const { unread, critical } = bellCounts(feed.items, feed.totals, feed.prefs, feed.nowMs);
  const cap = (n: number) => (n > BADGE_MAX ? t("badge_overflow", "{max}+", { max: BADGE_MAX }) : String(n));

  const label = critical > 0
    ? t("bell_label_critical", "Notifications: {unread, plural, one {# item needs your attention} other {# items need your attention}}, {critical, plural, one {# critical warning} other {# critical warnings}}", { unread, critical })
    : unread > 0
      ? t("bell_label_unread", "Notifications: {unread, plural, one {# item needs your attention} other {# items need your attention}}", { unread })
      : t("bell_label", "Notifications");

  const state = critical > 0 ? styles.critical : unread > 0 ? styles.routine : "";

  return (
    <div className={`${styles.wrap} ${state}`}>
      <button
        ref={buttonRef}
        type="button"
        className={buttonClassName}
        onClick={() => { if (!open) feed.refresh(); setOpen((v) => !v); }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        title={label}
      >
        <Bell className={iconSize.s19} />
      </button>
      {/* Indicators sit outside the button so header rules that hide button labels on phones do not hide them. */}
      {critical > 0 && <span className={styles.ring} aria-hidden="true" />}
      {critical === 0 && unread > 0 && <span className={styles.dot} aria-hidden="true" />}
      {/* One counter: red while any critical warning is active (the count is in the label), the accent colour otherwise. */}
      {unread + critical > 0 && <span className={`${styles.badge} ${critical > 0 ? styles.badgeCritical : ""}`} aria-hidden="true">{cap(Math.max(unread, critical))}</span>}
      {open && <NotificationDrawer feed={feed} onClose={() => { setOpen(false); buttonRef.current?.focus(); }} />}
    </div>
  );
}

export default NotificationBell;
