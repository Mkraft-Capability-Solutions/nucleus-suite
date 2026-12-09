"use client";

import { useState, type FormEvent } from "react";
import { Gift } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { Field, Select, Textarea } from "@/design/redesign/ui";
import {
  CheckList, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, FactList, InlineError, KitDialog, NumberStepper, SummaryHeadline,
  type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { FilledField } from "@/components/Common/FilledField";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useNotify, type PersonOption } from "./shared";
import { grantCompOff } from "./data";
import { MAX_COFF_GRANT_DAYS, isoToday, rangeLabel } from "./format";

const NS = "modules.Leave.CompOff";
const NOTE_MAX = 300;
const DEFAULT_GRANT_DAYS = "1";
const DAY_STEP = 0.5;

/** Comp-off grant: POST through grantCompOff (employee, the day worked, days earned, an optional note). */
export default function CompOffGrant({ people, onClose, onSaved }: { people: PersonOption[]; onClose: () => void; onSaved: () => void }) {
  const { t, locale } = useTranslation();
  const notify = useNotify();
  const today = isoToday();
  const [employeeId, setEmployeeId] = useState(people[0]?.id ?? "");
  const [earnedOn, setEarnedOn] = useState(today);
  const [days, setDays] = useState(DEFAULT_GRANT_DAYS);
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const value = Number(days);
  const person = people.find((option) => option.id === employeeId)?.label ?? null;
  const daysOk = value > 0 && value <= MAX_COFF_GRANT_DAYS;
  const dateOk = Boolean(earnedOn) && earnedOn <= today;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!employeeId) next.employee = t(NS, "err_employee");
    if (!earnedOn) next.earnedOn = t(NS, "err_date_required");
    else if (earnedOn > today) next.earnedOn = t(NS, "err_date_future");
    if (!daysOk) next.days = t(NS, "err_days", { max: MAX_COFF_GRANT_DAYS });
    setErrors(next);
    const first = ["employee", "earnedOn", "days"].find((key) => next[key]);
    if (first) {
      document.getElementById({ employee: "coff-employee", earnedOn: "coff-date", days: "coff-days" }[first] ?? "")?.focus();
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      await grantCompOff({ employeeId, earnedOn, days: value, ...(note.trim() ? { note: note.trim() } : {}) });
      notify.success(t(NS, "granted_title"), t(NS, "granted_body"));
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const checks: CheckItem[] = [
    { id: "date", severity: dateOk ? "ok" : "block", text: t(NS, "check_date") },
    { id: "days", severity: daysOk ? "ok" : "block", text: t(NS, "check_days", { max: MAX_COFF_GRANT_DAYS }) },
    { id: "expiry", severity: "info", text: t(NS, "check_expiry") },
  ];
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : !employeeId || !dateOk || !daysOk ? { tone: "idle", text: t(NS, "foot_idle") }
      : { tone: "ready", text: t(NS, "foot_ready", { days: value, name: person ?? "", date: rangeLabel(earnedOn, earnedOn, locale) }) };

  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy="coff-grant-title" busy={saving}>
      <DialogFrame titleId="coff-grant-title" title={t(NS, "drawer_title")} subtitle={t(NS, "drawer_description")} icon={Gift} tone="ok"
        onClose={onClose} closeLabel={t(NS, "cancel")} closeDisabled={saving} onSubmit={(event) => void submit(event)} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{t(NS, "cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={saving}>{t(NS, "submit")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t(NS, "summary")} aside={(
          <>
            <SummaryHeadline eyebrow={t(NS, "summary")} value={daysOk ? new Intl.NumberFormat(locale).format(value) : t(NS, "dash")} unit={t(NS, "unit_days", { count: daysOk ? value : 0 })} caption={person ?? undefined} />
            <FactList items={[
              { id: "who", label: t(NS, "col_employee"), value: person ?? t(NS, "dash"), tone: person ? undefined : "muted" },
              { id: "date", label: t(NS, "field_date"), value: earnedOn ? rangeLabel(earnedOn, earnedOn, locale) : t(NS, "dash") },
              { id: "note", label: t(NS, "field_note"), value: note.trim() || t(NS, "dash"), tone: note.trim() ? undefined : "muted" },
            ]} />
            <CheckList label={t(NS, "checks")} items={checks} />
          </>
        )}>
          {failure && <InlineError message={failure} />}
          <DialogSection id="coff-who" step={1} done={Boolean(employeeId)} title={t(NS, "col_employee")}>
            <Field id="coff-employee" label={t(NS, "col_employee")} required error={errors.employee}>
              <Select id="coff-employee" value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
                {people.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </Select>
            </Field>
          </DialogSection>
          <DialogSection id="coff-what" step={2} done={dateOk && daysOk} title={t(NS, "heading_earned")}>
            <DialogGrid>
              <FilledField id="coff-date" type="date" required max={today} label={t(NS, "field_date")} value={earnedOn} error={errors.earnedOn} onChange={(event) => setEarnedOn(event.target.value)} />
              <NumberStepper id="coff-days" value={days} onChange={setDays} step={DAY_STEP} min={DAY_STEP} max={MAX_COFF_GRANT_DAYS} invalid={Boolean(errors.days)}
                decrementLabel={t(NS, "less")} incrementLabel={t(NS, "more")} />
            </DialogGrid>
            {errors.days && <InlineError message={errors.days} />}
          </DialogSection>
          <DialogSection id="coff-note-head" step={3} done={note.trim() !== ""} title={t(NS, "field_note")} grow>
            <Field id="coff-note" label={t(NS, "field_note")} hint={t(NS, "field_note_hint")}>
              <Textarea id="coff-note" rows={4} maxLength={NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
            </Field>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
