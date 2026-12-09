"use client";

import { Briefcase, CalendarClock, CheckCircle2, MapPin, UserRound, XCircle } from "lucide-react";
import base from "../../RecruitmentView.module.css";
import type { Translate } from "../../workspaceHttp";
import { formatDate } from "../parts";
import { checkLabel } from "./labels";
import styles from "./InternalMobility.module.css";
import { IM_NS, type Capabilities, type InternalJob } from "./types";

type Props = {
  t: Translate;
  locale: string;
  jobs: InternalJob[];
  capabilities: Capabilities;
  onApply: (job: InternalJob) => void;
  onOpenApplication: () => void;
  onClose: (job: InternalJob) => void;
};

function RuleSummary({ t, job }: { t: Translate; job: InternalJob }) {
  const { managerNoticeDays } = job.posting.rules;
  return (
    <span className={styles.ruleNote}>
      {managerNoticeDays === null
        ? t(`${IM_NS}.notice_mandatory`, "The current manager must acknowledge before screening")
        : t(`${IM_NS}.notice_rule`, "Current manager notice: {days, plural, one {# day} other {# days}}", { days: managerNoticeDays })}
    </span>
  );
}

/** Open internal postings as cards; each card states the viewer's own eligibility, rule by rule. */
export default function JobBoard({ t, locale, jobs, capabilities, onApply, onOpenApplication, onClose }: Props) {
  if (jobs.length === 0) return <p className={base.emptyNote}>{t(`${IM_NS}.board_empty`, "No internal job is open right now.")}</p>;
  return (
    <div className={styles.jobGrid}>
      {jobs.map((job) => {
        const eligibility = job.myEligibility;
        const open = job.posting.status === "open";
        const role = job.designation ?? job.title ?? job.code ?? "";
        return (
          <article key={job.requisitionId} className={styles.jobCard} aria-labelledby={`ijp-${job.requisitionId}`}>
            <div className={styles.jobHead}>
              <div>
                <h3 id={`ijp-${job.requisitionId}`} className={styles.jobTitle}>{role}</h3>
                <span className={base.sub}>{[job.code, job.department].filter(Boolean).join(" · ")}</span>
              </div>
              {open
                ? <span className={`${base.badge} ${base.badgeSuccess}`}>{t(`${IM_NS}.status_open`, "Open")}</span>
                : <span className={`${base.badge} ${base.badgeMuted}`}>{t(`${IM_NS}.status_closed`, "Closed")}</span>}
            </div>
            <div className={styles.meta}>
              <span className={styles.metaItem}><MapPin size={13} aria-hidden="true" />{job.posting.targetLocation}</span>
              <span className={styles.metaItem}><CalendarClock size={13} aria-hidden="true" />{t(`${IM_NS}.closes_on`, "Closes {date}", { date: formatDate(job.posting.closesOn, locale) })}</span>
              {job.positions !== null && <span className={styles.metaItem}><Briefcase size={13} aria-hidden="true" />{t(`${IM_NS}.positions`, "{count, plural, one {# position} other {# positions}}", { count: job.positions })}</span>}
              {job.hiringManager && <span className={styles.metaItem}><UserRound size={13} aria-hidden="true" />{t(`${IM_NS}.hiring_manager`, "Hiring manager: {name}", { name: job.hiringManager })}</span>}
              {job.applicantCount !== null && <span className={styles.metaItem}>{t(`${IM_NS}.applicants`, "{count, plural, one {# applicant} other {# applicants}}", { count: job.applicantCount })}</span>}
            </div>
            {job.posting.summary && <p className={styles.summary}>{job.posting.summary}</p>}
            <RuleSummary t={t} job={job} />
            {eligibility && (
              <div>
                <span className={base.sub}>{t(`${IM_NS}.eligibility`, "Your eligibility")}</span>
                <ul className={styles.checklist}>
                  {eligibility.checks.map((check) => (
                    <li key={check.rule} className={styles.check}>
                      {check.passed
                        ? <CheckCircle2 size={14} className={styles.checkPass} aria-label={t(`${IM_NS}.check_met`, "Met")} />
                        : <XCircle size={14} className={styles.checkFail} aria-label={t(`${IM_NS}.check_not_met`, "Not met")} />}
                      <span>{checkLabel(t, check, locale)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className={styles.jobFoot}>
              {capabilities.manage && open
                ? <button type="button" className={base.btnGhost} onClick={() => onClose(job)}>{t(`${IM_NS}.close_posting`, "Close posting")}</button>
                : <span />}
              {job.myApplicationId
                ? <button type="button" className={base.btnSecondary} onClick={onOpenApplication}>{t(`${IM_NS}.view_application`, "View my application")}</button>
                : capabilities.apply && open && (
                  <button type="button" className={base.btnPrimary} onClick={() => onApply(job)} disabled={!eligibility?.eligible}
                    title={eligibility?.eligible ? undefined : t(`${IM_NS}.not_eligible`, "You do not meet every eligibility rule")}>
                    {t(`${IM_NS}.apply`, "Apply")}
                  </button>
                )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
