"use client";

import { useState, type FormEvent } from "react";
import { DoorOpen } from "lucide-react";
import {
  CheckList, DialogBody, DialogButton, DialogFrame, DialogSection, InlineError, KitDialog, PersonChip, SummaryHeadline, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { FilledField } from "@/components/Common/FilledField";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useLc, useNotify } from "./shared";
import { startExit } from "./data";
import { EXIT_REASON_MAX, daysUntil, validateExit } from "./format";
import type { PersonOption } from "./forms";
import styles from "./LifecycleDialogs.module.css";

const FIELD_ID: Record<string, string> = { employee: "ex-employee", date: "ex-date", reason: "ex-reason" };

/**
 * Start an exit (POST /api/v1/offboarding/cases): leaver, last working day and reason, with a summary of the countdown
 * to the last day and what the exit sets in motion (no-dues clearance, then the full & final).
 */
export function StartExitForm({ people, onClose, onSaved }: { people: PersonOption[]; onClose: () => void; onSaved: () => void }) {
  const { tr, date, locale } = useLc("forms");
  const { tr: exitTr } = useLc("exits");
  const notify = useNotify();
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [lastWorkingDate, setLastWorkingDate] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const person = people.find((entry) => entry.id === employeeId) ?? null;
  const days = daysUntil(lastWorkingDate || null);
  const countdown = days === null ? undefined : days === 0 ? exitTr("today") : days > 0 ? exitTr("in_days", { count: days }) : exitTr("days_ago", { count: -days });
  const error = (key: string) => (errors[key] ? tr(errors[key]) : undefined);
  const clear = (key: string) => {
    setFailure(null);
    if (errors[key]) setErrors((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key)));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const next = validateExit({ employeeId, lastWorkingDate, reason });
    setErrors(next);
    const first = Object.keys(next)[0];
    if (first) {
      document.getElementById(FIELD_ID[first] ?? "")?.focus();
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      await startExit({ employeeId, reason: reason.trim(), lastWorkingDate });
      notify.success(tr("toast_exit_title"), tr("toast_exit_body"));
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const ready = Boolean(person && lastWorkingDate && reason.trim());
  const firstError = Object.values(errors)[0];
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : firstError ? { tone: "block", text: tr(firstError) }
      : ready && person ? { tone: "ready", text: tr("foot_exit_ready", { name: person.name ?? person.label, date: date(lastWorkingDate) }) }
        : { tone: "idle", text: tr("foot_exit_idle") };

  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy="start-exit-title" busy={saving}>
      <DialogFrame titleId="start-exit-title" icon={DoorOpen} tone="warn" title={tr("exit_title")} subtitle={tr("exit_description")}
        onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tr("close")} closeDisabled={saving} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{tr("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={DoorOpen} busy={saving}>{tr("exit_submit")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={tr("exit_summary")}
          aside={(
            <>
              <SummaryHeadline eyebrow={tr("last_day")} value={lastWorkingDate ? date(lastWorkingDate) : tr("day_not_set")} caption={countdown} />
              <PersonChip label={tr("leaver_aria")} name={person ? person.name ?? person.label : null} missingText={tr("leaver_none")} locale={locale} tone="warn"
                meta={person ? [person.code, person.joiningDate ? tr("joined_on", { date: date(person.joiningDate) }) : null] : undefined} />
              <DialogSection id="ex-next-heading" icon={DoorOpen} tone="info" title={tr("next_heading")}>
                <CheckList label={tr("next_heading")} items={[
                  { id: "record", severity: "info", text: tr("next_record") },
                  { id: "clearance", severity: "info", text: tr("toast_exit_body") },
                  { id: "settle", severity: "info", text: exitTr("settle_hint") },
                ]} />
              </DialogSection>
            </>
          )}>
          {failure && <InlineError message={failure} />}
          <DialogSection id="ex-employee-heading" step={1} done={Boolean(person)} title={tr("leaver_heading")}>
            <FilledField as="select" id="ex-employee" required label={tr("employee")} value={employeeId} error={error("employee")}
              hint={people.length === 0 ? tr("people_empty") : undefined}
              onChange={(event) => { setEmployeeId(event.target.value); clear("employee"); }}>
              <option value="">{tr("choose_employee")}</option>
              {people.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </FilledField>
          </DialogSection>
          <DialogSection id="ex-date-heading" step={2} done={Boolean(lastWorkingDate)} title={tr("when_heading")}>
            <FilledField id="ex-date" type="date" required label={tr("last_day")} value={lastWorkingDate} error={error("date")} hint={countdown}
              onChange={(event) => { setLastWorkingDate(event.target.value); clear("date"); }} />
          </DialogSection>
          <DialogSection id="ex-reason-heading" step={3} done={Boolean(reason.trim())} title={tr("reason_heading")} grow>
            <div className={styles.grow}>
              <FilledField as="textarea" id="ex-reason" required rows={5} maxLength={EXIT_REASON_MAX} label={tr("reason")} value={reason} error={error("reason")}
                hint={tr("reason_hint_count", { count: reason.length, max: EXIT_REASON_MAX })}
                onChange={(event) => { setReason(event.target.value); clear("reason"); }} />
            </div>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
