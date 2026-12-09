"use client";

import { useState } from "react";
import { Ban, Check, CheckCircle2, Circle, CircleAlert, DoorOpen, ListChecks, Wallet } from "lucide-react";
import {
  Callout, DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, InlineError, KitDialog, Meter, PersonChip, Pill, StatTiles,
  type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { missingText } from "@/lib/display/missing";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useLc, useNotify, useOwnerLabel } from "./shared";
import { clearItem, settleCase, waiveItem, type ClearanceItem, type ExitCase } from "./data";
import { daysUntil, exitState } from "./format";
import { dialogTone, share } from "./dialogTone";
import { SettleDialog, WaiveDialog } from "./ExitConfirms";
import styles from "./LifecycleDialogs.module.css";

type Props = { entry: ExitCase; canManage: boolean; canSettle: boolean; onClose: () => void; onChanged: () => void };

/** One leaver's exit (review panel): who, how far the no-dues clearance is, each item with clear / waive, then full & final. */
export function ExitDrawer({ entry, canManage, canSettle, onClose, onChanged }: Props) {
  const { tr, common, date, number, locale } = useLc("exits");
  const ownerLabel = useOwnerLabel();
  const notify = useNotify();
  const [busy, setBusy] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [waiving, setWaiving] = useState<ClearanceItem | null>(null);
  const [confirmSettle, setConfirmSettle] = useState(false);
  const state = exitState({ settledCase: entry.settledCase, items: entry.items.length, settled: entry.settled, blockingOpen: entry.blockingOpen });
  const leaver = entry.leaverName ?? tr("exit_fallback");
  const open = entry.items.length - entry.settled;
  const days = daysUntil(entry.lastWorkingDay);
  const countdown = days === null || entry.settledCase ? undefined : days === 0 ? tr("today") : days > 0 ? tr("in_days", { count: days }) : tr("days_ago", { count: -days });

  async function act(id: string, run: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(id);
    setFailure(null);
    try {
      await run();
      notify.success(done, leaver);
      onChanged();
      return true;
    } catch (cause) {
      setFailure(userErrorMessage(cause));
      return false;
    } finally {
      setBusy(null);
    }
  }

  function itemNote(item: ClearanceItem): string {
    const parts: string[] = [item.owner_name ?? ownerLabel(item.owner_code)];
    if (item.status === "waived") parts.push(item.waive_reason ? tr("note_waived_reason", { reason: item.waive_reason }) : tr("note_waived"));
    else if (item.status === "cleared") parts.push(item.cleared_on ? tr("note_cleared_on", { date: date(item.cleared_on) }) : tr("note_cleared"));
    else if (item.status === "held") parts.push(tr("note_held"));
    if (item.recovery_description) parts.push(tr("note_recovery", { text: item.recovery_description }));
    return parts.join(" · ");
  }

  const status: FootStatusValue = entry.settledCase
    ? { tone: "ready", text: tr("foot_settled") }
    : state.canSettle
      ? { tone: "ready", text: tr("foot_ready", { name: leaver }) }
      : { tone: "warn", text: tr("foot_blocked", { count: open }) };

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="exit-review-title" busy={busy !== null}>
      <DialogFrame as="div" titleId="exit-review-title" icon={DoorOpen} tone="warn" title={tr("review_title")} subtitle={tr("review_subtitle")}
        onClose={onClose} closeLabel={tr("close")} closeDisabled={busy !== null} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy !== null}>{tr("close")}</DialogButton>
            {canSettle && !entry.settledCase && (
              <DialogButton variant="primary" intent="success" icon={Wallet} disabled={!state.canSettle} busy={busy === "settle"} onClick={() => setConfirmSettle(true)}>{tr("settle")}</DialogButton>
            )}
          </>
        )}>
        <DialogBody>
          <div className={styles.who}>
            <PersonChip label={tr("leaver_aria")} name={leaver} locale={locale} tone="warn"
              meta={[entry.leaverCode ?? missingText(locale), entry.resignedOn ? tr("resigned_on", { date: date(entry.resignedOn) }) : null]} />
            <Pill tone={dialogTone(state.tone)}>{common(`exit_${state.key}`)}</Pill>
          </div>
          {failure && <InlineError message={failure} />}
          <StatTiles items={[
            { id: "day", label: tr("tile_last_day"), value: date(entry.lastWorkingDay), note: countdown, icon: DoorOpen, tone: days !== null && days < 0 && !entry.settledCase ? "danger" : undefined },
            { id: "done", label: tr("tile_cleared"), value: tr("items_done", { done: entry.settled, total: entry.items.length }), icon: CheckCircle2, tone: "ok" },
            { id: "blocking", label: tr("tile_blocking"), value: number(entry.blockingOpen), icon: CircleAlert, tone: entry.blockingOpen > 0 ? "warn" : undefined },
          ]} />
          <Meter value={share(entry.settled, entry.items.length)} label={tr("meter_label")} valueText={tr("meter_value", { done: entry.settled, total: entry.items.length })} tone={state.canSettle || entry.settledCase ? "ok" : "warn"} />
          {entry.settledCase
            ? <Callout tone="ok">{tr("settled_note")}</Callout>
            : !state.canSettle && <Callout tone="info">{tr("settle_hint")}</Callout>}
          <DialogSection id="exit-clearance-heading" icon={ListChecks} title={tr("drawer_heading", { done: entry.settled, total: entry.items.length })}>
            {entry.items.length === 0 ? <EmptyState icon={ListChecks} title={tr("no_items")} /> : (
              <ol className={styles.items}>
                {entry.items.map((item) => {
                  const settled = item.status === "cleared" || item.status === "waived";
                  const Icon = settled ? CheckCircle2 : Circle;
                  return (
                    <li key={item.id} className={styles.item} data-done={settled} data-blocking={item.blocking && !settled}>
                      <Icon size={20} className={styles.itemIcon} aria-hidden="true" />
                      <span className={styles.itemText}>
                        <span className={styles.itemTitle}>{item.item_name}{item.blocking && !settled && <Pill tone="warn">{tr("blocks")}</Pill>}</span>
                        <span className={styles.itemMeta}>{itemNote(item)}</span>
                      </span>
                      {canManage && item.status === "open" && (
                        <span className={styles.itemActions}>
                          <DialogButton icon={Check} busy={busy === item.id} disabled={busy !== null && busy !== item.id} onClick={() => void act(item.id, () => clearItem(item.id), tr("toast_cleared"))}>{tr("clear")}</DialogButton>
                          <DialogButton variant="ghost" icon={Ban} disabled={busy !== null} onClick={() => setWaiving(item)}>{tr("waive")}</DialogButton>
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
      <WaiveDialog item={waiving} busy={waiving !== null && busy === waiving.id} onCancel={() => setWaiving(null)}
        onConfirm={async (item, reason) => {
          const ok = await act(item.id, () => waiveItem(item.id, reason), tr("toast_waived"));
          if (ok) setWaiving(null);
          return ok;
        }} />
      <SettleDialog open={confirmSettle} entry={entry} leaver={leaver} busy={busy === "settle"} onCancel={() => setConfirmSettle(false)}
        onConfirm={async () => {
          const ok = await act("settle", () => settleCase(entry.caseId), tr("toast_settled"));
          if (ok) setConfirmSettle(false);
        }} />
    </KitDialog>
  );
}
