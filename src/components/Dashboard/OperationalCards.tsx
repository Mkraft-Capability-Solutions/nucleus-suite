"use client";

import { Briefcase, CalendarClock, ChevronRight, ClipboardCheck, Megaphone, Pin } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { useApiRead } from "@/lib/http/use-api-read";
import styles from "./OperationalCards.module.css";
import own from './OperationalCards.module.css';

/**
 * The three operational cards under every console: items needing a decision (GET /api/v1/home → attention),
 * company broadcasts (announcements already loaded by HRMSContext) and active projects (GET /api/v1/projects).
 * Every card has loading, empty and error states; nothing is invented when a source returns no rows.
 */

const NS = "components.Dashboard.OperationalCards";
const FOCUS_LIMIT = 5;
const BROADCAST_LIMIT = 3;
const PROJECT_LIMIT = 3;

type AttentionItem = { id: string; domain: "leave" | "payroll" | "compliance"; title: string; status: string; days: number | null; date: string | null; subject: string | null };
type HomePayload = { attention: AttentionItem[] };
type Project = { id: string; title: string; dueDate: string | null; progressPercent: number | null; members: Array<{ name: string }>; taskCounts: Record<string, number> };
export type Broadcast = { id: string; title: string; author?: string; date?: string; pinned?: boolean };

type Props = {
  announcements: readonly Broadcast[];
  onOpenBroadcasts: () => void;
  onNavigate: (tab: string) => void;
};

const DOMAIN_TAB: Record<AttentionItem["domain"], string> = { leave: "leave", payroll: "payroll", compliance: "compliance" };

function formatDate(value: string | null, locale: string): string | null {
  if (!value) return null;
  const parsed = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat(locale || undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(parsed);
}

function Skeleton() {
  return (
    <div className={styles.skeleton} aria-hidden="true">
      <span /><span /><span />
    </div>
  );
}

export default function OperationalCards({ announcements, onOpenBroadcasts, onNavigate }: Props) {
  const { t, locale } = useTranslation();
  const home = useApiRead<HomePayload>("/api/v1/home");
  const projects = useApiRead<Project[]>("/api/v1/projects");

  const focusTitle = (item: AttentionItem) => {
    if (item.domain === "leave") return item.subject ? t(NS, "focus_leave_named", { name: item.subject }) : t(NS, "focus_leave");
    if (item.domain === "payroll") return t(NS, "focus_payroll");
    return item.subject ?? t(NS, "focus_compliance");
  };
  const focusDetail = (item: AttentionItem) => {
    const date = formatDate(item.date, locale);
    if (item.domain === "leave" && item.days !== null && date) return t(NS, "focus_leave_detail", { days: item.days, date });
    if (item.domain === "compliance" && date) return t(NS, "focus_due", { date });
    // A payroll anomaly's subject is its internal rule code, which is not shown on screen.
    return null;
  };

  const attention = home.state.status === "ready" ? home.state.data.attention ?? [] : [];

  return (
    <div className={styles.grid}>
      <section className={styles.card} aria-labelledby="ops-focus-title">
        <header className={styles.head}>
          <h3 id="ops-focus-title" className={styles.title}>
            <span className={`${styles.icon} ${styles.hueFocus}`}><ClipboardCheck size={16} aria-hidden="true" /></span>
            {t(NS, "focus_title")}
          </h3>
          {home.state.status === "ready" && (
            <span className={styles.countPill}>{t(NS, "focus_pending", { count: attention.length })}</span>
          )}
        </header>
        {home.state.status === "loading" && <Skeleton />}
        {home.state.status === "error" && (
          <div className={styles.empty} role="status">
            <p>{t(NS, home.state.forbidden ? "focus_forbidden" : "load_error")}</p>
            {!home.state.forbidden && <button type="button" className={styles.link} onClick={home.reload}>{t(NS, "retry")}</button>}
          </div>
        )}
        {home.state.status === "ready" && attention.length === 0 && (
          <div className={styles.empty} role="status"><p>{t(NS, "focus_empty")}</p></div>
        )}
        {attention.length > 0 && (
          <ul className={styles.list}>
            {attention.slice(0, FOCUS_LIMIT).map((item) => {
              const detail = focusDetail(item);
              return (
                <li key={`${item.domain}-${item.id}`}>
                  <button type="button" className={styles.row} onClick={() => onNavigate(DOMAIN_TAB[item.domain])}>
                    <span className={`${styles.dot} ${styles[`domain_${item.domain}`]}`} aria-hidden="true" />
                    <span className={styles.rowText}>
                      <span className={styles.rowTitle} title={focusTitle(item)}>{focusTitle(item)}</span>
                      {detail && <span className={styles.rowMeta}>{detail}</span>}
                    </span>
                    <span className={styles.badge}>{t(NS, `domain_${item.domain}`)}</span>
                    <ChevronRight size={14} aria-hidden="true" className={styles.chevron} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className={styles.card} aria-labelledby="ops-broadcast-title">
        <header className={styles.head}>
          <h3 id="ops-broadcast-title" className={styles.title}>
            <span className={`${styles.icon} ${styles.hueBroadcast}`}><Megaphone size={16} aria-hidden="true" /></span>
            {t(NS, "broadcast_title")}
          </h3>
          {announcements.length > 0 && (
            <button type="button" className={styles.link} onClick={onOpenBroadcasts}>{t(NS, "view_all", { count: announcements.length })}</button>
          )}
        </header>
        {announcements.length === 0 ? (
          <div className={styles.empty} role="status"><p>{t(NS, "broadcast_empty")}</p></div>
        ) : (
          <ul className={styles.list}>
            {announcements.slice(0, BROADCAST_LIMIT).map((item) => (
              <li key={item.id}>
                <button type="button" className={`${styles.row} ${item.pinned ? styles.pinned : ""}`} onClick={onOpenBroadcasts}>
                  <span className={styles.rowText}>
                    <span className={styles.rowTitle} title={item.title}>{item.title}</span>
                    {(item.author || item.date) && <span className={styles.rowMeta}>{[item.author, item.date].filter(Boolean).join(" · ")}</span>}
                  </span>
                  {item.pinned && <Pin size={14} aria-label={t(NS, "pinned")} className={styles.pinIcon} />}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.card} aria-labelledby="ops-projects-title">
        <header className={styles.head}>
          <h3 id="ops-projects-title" className={styles.title}>
            <span className={`${styles.icon} ${styles.hueProjects}`}><Briefcase size={16} aria-hidden="true" /></span>
            {t(NS, "projects_title")}
          </h3>
          <button type="button" className={styles.link} onClick={() => onNavigate("projects")}>{t(NS, "projects_open_board")}</button>
        </header>
        {projects.state.status === "loading" && <Skeleton />}
        {projects.state.status === "error" && (
          <div className={styles.empty} role="status">
            <p>{t(NS, projects.state.forbidden ? "projects_forbidden" : "load_error")}</p>
            {!projects.state.forbidden && <button type="button" className={styles.link} onClick={projects.reload}>{t(NS, "retry")}</button>}
          </div>
        )}
        {projects.state.status === "ready" && projects.state.data.length === 0 && (
          <div className={styles.empty} role="status"><p>{t(NS, "projects_empty")}</p></div>
        )}
        {projects.state.status === "ready" && projects.state.data.length > 0 && (
          <ul className={styles.list}>
            {projects.state.data.slice(0, PROJECT_LIMIT).map((project) => {
              const due = formatDate(project.dueDate, locale);
              const tasks = Object.values(project.taskCounts ?? {}).reduce((sum, n) => sum + n, 0);
              return (
                <li key={project.id} className={styles.project}>
                  <div className={styles.projectHead}>
                    <span className={styles.rowTitle} title={project.title}>{project.title}</span>
                    <span className={styles.percent}>
                      {project.progressPercent === null ? t(NS, "projects_no_tasks") : t(NS, "projects_percent", { value: Math.round(project.progressPercent) })}
                    </span>
                  </div>
                  <div
                    className={styles.track}
                    role="progressbar"
                    aria-label={project.title}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={project.progressPercent === null ? undefined : Math.round(project.progressPercent)}
                  >
                    <span className={`${styles.fill ?? ''} ${own.fillDynInlineSize}`} style={{ '--ic-1': `${project.progressPercent ?? 0}%` }} />
                  </div>
                  <span className={styles.rowMeta}>
                    {t(NS, "projects_meta", { tasks, members: project.members?.length ?? 0 })}
                    {due && <><CalendarClock size={12} aria-hidden="true" className={styles.metaIcon} />{due}</>}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
