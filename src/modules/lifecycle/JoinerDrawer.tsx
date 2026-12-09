"use client";

import { useState } from "react";
import { CalendarDays, Check, CheckCircle2, Circle, CircleAlert, ListChecks, UserPlus } from "lucide-react";
import {
  Callout, DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, InlineError, KitDialog, Meter, PersonChip, Pill, StatTiles,
  type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { missingText } from "@/lib/display/missing";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useLc, useNotify, useOwnerLabel } from "./shared";
import { completeTask, type Joiner } from "./data";
import { daysUntil, joinerState } from "./format";
import { dialogTone, share } from "./dialogTone";
import styles from "./LifecycleDialogs.module.css";

const fullName = (joiner: Joiner) => `${joiner.employee.firstName} ${joiner.employee.lastName}`.trim();

/** One joiner's onboarding (review panel): who, how close day one is, and each checklist step with "mark done". */
export function JoinerDrawer({ joiner, canManage, onClose, onChanged }: { joiner: Joiner; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const { tr, common, date, number, locale } = useLc("joiners");
  const { tr: exitTr } = useLc("exits");
  const ownerLabel = useOwnerLabel();
  const notify = useNotify();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const name = fullName(joiner);
  const state = joinerState(joiner);
  const pendingRequired = joiner.tasks.filter((task) => task.required && task.status !== "done").length;
  const days = daysUntil(joiner.employee.joiningDate);
  const countdown = days === null ? undefined : days === 0 ? exitTr("today") : days > 0 ? exitTr("in_days", { count: days }) : exitTr("days_ago", { count: -days });

  async function done(taskId: string, title: string) {
    setBusy(taskId);
    setFailure(null);
    try {
      await completeTask(taskId);
      notify.success(tr("toast_done"), `${title} · ${name}`);
      onChanged();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  const status: FootStatusValue = joiner.total === 0
    ? { tone: "idle", text: tr("foot_no_steps") }
    : pendingRequired === 0
      ? { tone: "ready", text: tr("foot_ready", { name }) }
      : { tone: "warn", text: tr("drawer_pending", { count: pendingRequired }) };

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="joiner-review-title" busy={busy !== null}>
      <DialogFrame as="div" titleId="joiner-review-title" icon={UserPlus} tone="ok" title={tr("review_title")} subtitle={tr("review_subtitle")}
        onClose={onClose} closeLabel={tr("close")} closeDisabled={busy !== null} status={status}
        actions={<DialogButton onClick={onClose} disabled={busy !== null}>{tr("close")}</DialogButton>}>
        <DialogBody>
          <div className={styles.who}>
            <PersonChip label={tr("joiner_aria")} name={name || missingText(locale)} locale={locale} tone="ok"
              meta={[joiner.employee.code, joiner.employee.designation || null, joiner.employee.department || null]} />
            <Pill tone={dialogTone(state.tone)}>{common(`state_${state.key}`)}</Pill>
          </div>
          {failure && <InlineError message={failure} />}
          <StatTiles items={[
            { id: "joining", label: tr("tile_joining"), value: date(joiner.employee.joiningDate), note: countdown, icon: CalendarDays },
            { id: "done", label: tr("tile_done"), value: tr("steps_done", { done: joiner.done, total: joiner.total }), icon: CheckCircle2, tone: "ok" },
            { id: "required", label: tr("tile_required"), value: number(pendingRequired), icon: CircleAlert, tone: pendingRequired > 0 ? "warn" : undefined },
          ]} />
          <Meter value={share(joiner.done, joiner.total)} label={tr("meter_label")} valueText={tr("meter_value", { done: joiner.done, total: joiner.total })} tone={pendingRequired === 0 ? "ok" : "warn"} />
          {joiner.total === 0
            ? <Callout tone="info">{tr("drawer_no_steps")}</Callout>
            : pendingRequired === 0
              ? <Callout tone="ok">{tr("drawer_ready", { name: name.split(" ")[0] ?? name })}</Callout>
              : <Callout tone="warn">{tr("drawer_pending", { count: pendingRequired })}</Callout>}
          <DialogSection id="joiner-checklist-heading" icon={ListChecks} title={tr("drawer_heading", { template: joiner.templateName, done: joiner.done, total: joiner.total })}>
            {joiner.tasks.length === 0 ? <EmptyState icon={ListChecks} title={tr("no_steps")} /> : (
              <ol className={styles.items}>
                {joiner.tasks.map((task) => {
                  const complete = task.status === "done";
                  const Icon = complete ? CheckCircle2 : Circle;
                  return (
                    <li key={task.id} className={styles.item} data-done={complete} data-blocking={task.required && !complete}>
                      <Icon size={20} className={styles.itemIcon} aria-hidden="true" />
                      <span className={styles.itemText}>
                        <span className={styles.itemTitle}>{task.title}{!task.required && <Pill tone="neutral">{tr("optional")}</Pill>}</span>
                        <span className={styles.itemMeta}>{ownerLabel(task.owner)}{complete ? ` · ${tr("done")}` : ""}</span>
                      </span>
                      {canManage && !complete && (
                        <span className={styles.itemActions}>
                          <DialogButton icon={Check} busy={busy === task.id} disabled={busy !== null && busy !== task.id} onClick={() => void done(task.id, task.title)}>{tr("mark_done")}</DialogButton>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
