"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { RotateCcw } from "lucide-react";
import { useHRMS } from "@/context/HRMSContext";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, PersonChip, StatTiles, type FootStatusValue } from "@/components/ui/dialog-kit";
import { calendarDaysLeft } from "./leave-popup-helpers";

export { calendarDaysLeft };
import { announceLeaveChanged, formatDays, formatLeaveDate, postLeave, todayIso, useLeaveT, useSubmitKey, type LeaveRequestRow } from "./leave-client";

const NS = "components.Leave.EarlyReturnDialog";

type ShowToast = (title: string, message: string, tone: string) => void;

/** Records an early return: POST /api/v1/leave-requests/{id}/early-return; the server re-credits the unused days. */
export default function EarlyReturnDialog({ request, onClose }: { request: LeaveRequestRow; onClose: () => void }) {
  const { t, locale } = useLeaveT();
  const hrms = useHRMS() as { showToast?: ShowToast } | null;
  const start = request.starts_on ?? "";
  const end = request.ends_on ?? "";
  const initial = todayIso() >= start && todayIso() <= end ? todayIso() : start;
  const [date, setDate] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const none = t(`${NS}.text_none`, "—");
  const { keyFor, settle } = useSubmitKey();
  const invalid = !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < start || date > end;
  const left = invalid ? null : calendarDaysLeft(date, end);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (invalid) {
      document.getElementById("early-return-date")?.focus();
      return;
    }
    if (lock.current) return;
    const body = { actualReturnDate: date };
    lock.current = true;
    setBusy(true);
    setMessage("");
    const result = await postLeave<{ leaveDaysCreditedBack?: number }>(`/api/v1/leave-requests/${encodeURIComponent(request.id)}/early-return`, body, keyFor(body), t(`${NS}.text_failure`, "The early return could not be recorded."));
    lock.current = false;
    setBusy(false);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    settle();
    const credited = result.data?.leaveDaysCreditedBack;
    hrms?.showToast?.(
      t(`${NS}.toast_title`, "Early return recorded"),
      typeof credited === "number" ? t(`${NS}.toast_body`, "{days} day(s) re-credited to the balance.", { days: formatDays(credited, locale) }) : t(`${NS}.toast_body_replay`, "Already recorded."),
      "success",
    );
    announceLeaveChanged();
    onClose();
  };

  const status: FootStatusValue = message ? { tone: "failed", text: message }
    : invalid ? { tone: "block", text: t(`${NS}.text_date_range`, "Choose a date within the approved period.") }
      : { tone: "ready", text: t(`${NS}.foot_ready`, "Days from {date} to {end} are re-credited; the server counts the working days.", { date: formatLeaveDate(date, locale), end: formatLeaveDate(end, locale) }) };

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="early-return-title" busy={busy}>
      <DialogFrame titleId="early-return-title" title={t(`${NS}.text_title`, "Record early return")} subtitle={t(`${NS}.subtitle`, "Unused approved days go back to the balance.")} icon={RotateCcw} tone="info"
        onClose={onClose} closeLabel={t(`${NS}.aria_close`, "Close")} closeDisabled={busy} onSubmit={submit} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.button_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy}>{busy ? t(`${NS}.button_saving`, "Saving…") : t(`${NS}.button_confirm`, "Record return")}</DialogButton>
          </>
        )}>
        <DialogBody>
          <PersonChip label={t(`${NS}.label_employee`, "Employee")} name={request.employee_name ?? request.employee_code} meta={[request.employee_code, request.department]} locale={locale} />
          <FactList items={[
            { id: "type", label: t(`${NS}.fact_type`, "Leave type"), value: request.leave_type_name ?? request.leave_type },
            { id: "period", label: t(`${NS}.fact_period`, "Approved period"), value: `${formatLeaveDate(start, locale)} – ${formatLeaveDate(end, locale)}` },
            { id: "days", label: t(`${NS}.fact_days`, "Approved days"), value: formatDays(request.requested_days, locale) },
          ]} />
          <DialogSection id="early-return-date-head" step={1} done={!invalid} title={t(`${NS}.label_date`, "Actual return date")}>
            <FilledField id="early-return-date" type="date" required min={start} max={end} value={date} label={t(`${NS}.label_date`, "Actual return date")}
              error={invalid ? t(`${NS}.text_date_range`, "Choose a date within the approved period.") : undefined}
              hint={t(`${NS}.text_date_help`, "Days from this date to the approved end date are re-credited.")} onChange={(event) => setDate(event.target.value)} />
          </DialogSection>
          <StatTiles items={[
            { id: "back", label: t(`${NS}.tile_back`, "Back on"), value: invalid ? none : formatLeaveDate(date, locale), tone: "info" },
            { id: "left", label: t(`${NS}.tile_left`, "Calendar days unused"), value: left === null ? none : formatDays(left, locale), tone: "ok" },
          ]} />
          <Callout tone="info">{t(`${NS}.callout`, "The server works out the days to re-credit from the leave calendar; the confirmed figure is shown when you save.")}</Callout>
          {message && <InlineError message={message} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
