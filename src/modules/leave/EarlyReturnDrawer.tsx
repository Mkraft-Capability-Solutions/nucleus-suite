"use client";

import { useState, type FormEvent } from "react";
import { Undo2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, PersonChip, StatTiles, type FootStatusValue } from "@/components/ui/dialog-kit";
import { calendarDaysLeft } from "@/components/Leave/EarlyReturnDialog";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useNotify } from "./shared";
import { returnEarly } from "./data";
import { LEAVE_NS, isoToday, leaveName, rangeLabel } from "./format";

const NS = "modules.Leave.MyLeave";

/** Records a return from leave before its end date; the API credits the unused days back. */
export default function EarlyReturnDrawer({ request, onClose, onSaved, who }: {
  request: { id: string; starts_on: string | null; ends_on: string | null; leave_type: string; requested_days: number };
  onClose: () => void; onSaved: () => void; who?: string;
}) {
  const { t, locale } = useTranslation();
  const notify = useNotify();
  const today = isoToday();
  const start = (request.starts_on ?? today).slice(0, 10);
  const end = (request.ends_on ?? today).slice(0, 10);
  const [date, setDate] = useState(today < start ? start : today > end ? end : today);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const invalid = !date || date < start || date > end;
  const left = invalid ? null : calendarDaysLeft(date, end);
  const dash = t(NS, "dash");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (invalid) {
      document.getElementById("er-date")?.focus();
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      const result = await returnEarly(request.id, date);
      const back = result?.data?.attributes?.leaveDaysCreditedBack;
      notify.success(t(NS, "return_saved_title"), back !== undefined ? t(NS, "return_saved_body", { count: back }) : t(NS, "return_saved_generic"));
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const rangeError = t(NS, "return_range", { from: rangeLabel(start, start, locale), to: rangeLabel(end, end, locale) });
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : invalid ? { tone: "block", text: rangeError }
      : { tone: "ready", text: t(NS, "return_foot", { date: rangeLabel(date, date, locale), end: rangeLabel(end, end, locale) }) };

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="er-title" busy={saving}>
      <DialogFrame titleId="er-title" title={t(NS, "return_title")} subtitle={t(NS, "return_subtitle")} icon={Undo2} tone="info"
        onClose={onClose} closeLabel={t(LEAVE_NS, "cancel")} closeDisabled={saving} onSubmit={(event) => void save(event)} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{t(LEAVE_NS, "cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={saving} disabled={invalid}>{t(NS, "return_submit")}</DialogButton>
          </>
        )}>
        <DialogBody>
          {who && <PersonChip label={t(NS, "return_employee")} name={who} locale={locale} />}
          <FactList items={[
            { id: "type", label: t(LEAVE_NS, "col_leave"), value: leaveName(request.leave_type, null, t(LEAVE_NS, "leave_fallback")) },
            { id: "period", label: t(LEAVE_NS, "col_dates"), value: rangeLabel(request.starts_on, request.ends_on, locale) },
            { id: "days", label: t(LEAVE_NS, "col_days"), value: t(LEAVE_NS, "days", { count: request.requested_days }) },
          ]} />
          <DialogSection id="er-date-head" step={1} done={!invalid} title={t(NS, "return_date")}>
            <FilledField id="er-date" type="date" required min={start} max={end} value={date} label={t(NS, "return_date")} hint={t(NS, "return_hint")}
              error={invalid ? rangeError : undefined} onChange={(event) => setDate(event.target.value)} />
          </DialogSection>
          <StatTiles items={[
            { id: "back", label: t(NS, "return_tile_back"), value: invalid ? dash : rangeLabel(date, date, locale), tone: "info" },
            { id: "left", label: t(NS, "return_tile_left"), value: left === null ? dash : new Intl.NumberFormat(locale).format(left), tone: "ok" },
          ]} />
          <Callout tone="info">{t(NS, "return_callout")}</Callout>
          {failure && <InlineError message={failure} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
