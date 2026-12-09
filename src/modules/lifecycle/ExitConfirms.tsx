"use client";

import { useState, type FormEvent } from "react";
import { Ban, Wallet } from "lucide-react";
import { Callout, CheckList, DialogBody, DialogButton, DialogFrame, KitDialog } from "@/components/ui/dialog-kit";
import { FilledField } from "@/components/Common/FilledField";
import { useLc } from "./shared";
import type { ClearanceItem, ExitCase } from "./data";
import { WAIVE_REASON_MAX, WAIVE_REASON_MIN } from "./format";
import styles from "./LifecycleDialogs.module.css";

/** Waive one clearance item: irreversible for the settlement, so a danger confirm with a reason for the audit trail. */
export function WaiveDialog({ item, busy, onCancel, onConfirm }: {
  item: ClearanceItem | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (item: ClearanceItem, reason: string) => Promise<boolean>;
}) {
  const { tr } = useLc("exits");
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const short = reason.trim().length < WAIVE_REASON_MIN;
  const close = () => {
    setReason("");
    setTouched(false);
    onCancel();
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item || busy) return;
    setTouched(true);
    if (short) {
      document.getElementById("waive-reason")?.focus();
      return;
    }
    if (await onConfirm(item, reason.trim())) {
      setReason("");
      setTouched(false);
    }
  }

  return (
    <KitDialog archetype="confirm" open={item !== null} onClose={close} labelledBy="waive-title" busy={busy}>
      <DialogFrame titleId="waive-title" icon={Ban} tone="danger" title={tr("waive_title")} subtitle={item?.item_name} onSubmit={(event) => void submit(event)}
        onClose={close} closeLabel={tr("close")} closeDisabled={busy}
        status={touched && short ? { tone: "block", text: tr("waive_reason_error", { min: WAIVE_REASON_MIN }) } : { tone: "warn", text: tr("waive_foot") }}
        actions={(
          <>
            <DialogButton onClick={close} disabled={busy}>{tr("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="danger" icon={Ban} busy={busy}>{tr("waive_action")}</DialogButton>
          </>
        )}>
        <DialogBody>
          <Callout tone="danger">{tr("waive_body", { item: item?.item_name ?? "" })}</Callout>
          <div className={styles.grow}>
            <FilledField as="textarea" id="waive-reason" required rows={4} maxLength={WAIVE_REASON_MAX} value={reason}
              label={tr("waive_reason_label", { min: WAIVE_REASON_MIN })}
              error={touched && short ? tr("waive_reason_error", { min: WAIVE_REASON_MIN }) : undefined}
              hint={tr("waive_count", { count: reason.length, max: WAIVE_REASON_MAX })}
              onChange={(event) => setReason(event.target.value)} onBlur={() => setTouched(true)} />
          </div>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

/** Compute the full & final: irreversible from here, so a confirm that lists what will be calculated. */
export function SettleDialog({ open, entry, leaver, busy, onCancel, onConfirm }: {
  open: boolean;
  entry: ExitCase;
  leaver: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
}) {
  const { tr, date } = useLc("exits");
  return (
    <KitDialog archetype="confirm" open={open} onClose={onCancel} labelledBy="settle-title" busy={busy}>
      <DialogFrame titleId="settle-title" icon={Wallet} tone="danger" title={tr("settle_title")}
        subtitle={tr("settle_subtitle", { name: leaver, date: date(entry.lastWorkingDay) })}
        onSubmit={(event) => { event.preventDefault(); if (!busy) void onConfirm(); }}
        onClose={onCancel} closeLabel={tr("close")} closeDisabled={busy}
        status={{ tone: "warn", text: tr("settle_foot") }}
        actions={(
          <>
            <DialogButton onClick={onCancel} disabled={busy}>{tr("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Wallet} busy={busy}>{tr("settle_confirm")}</DialogButton>
          </>
        )}>
        <DialogBody>
          <Callout tone="warn">{tr("settle_body")}</Callout>
          <CheckList label={tr("settle_checks")} items={[
            { id: "items", severity: "ok", text: tr("settle_check_items", { done: entry.settled, total: entry.items.length }) },
            { id: "irreversible", severity: "warn", text: tr("settle_check_final") },
          ]} />
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
