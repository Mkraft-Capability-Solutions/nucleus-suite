"use client";

import { useState } from "react";
import { Check, Pin, Save } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { userErrorMessage } from "@/lib/errors/user-message";
import {
  DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, Eyebrow, InlineError, KitDialog, Meter, Pill, SummaryHeadline, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { DEFAULT_PINS, MAX_PINS, type QuickAction } from "./quick-actions";
import type { useQuickActions } from "./QuickActions";
import styles from "./QuickActionsCustomise.module.css";

const NS = "modules.shell.QuickActions";
const TITLE_ID = "quick-actions-customise-title";
/** Module hue tokens (--hue-1 … --hue-8) cycled over the cards so neighbouring icons differ. */
const HUES = 8;

/**
 * Lets a member choose which actions to pin (up to MAX_PINS), or go back to their role's defaults (kit "form"):
 * the actions as selectable cards, beside a live preview of the + menu in the order they were picked.
 */
export function CustomiseQuickActions({ open, onClose, quick }: { open: boolean; onClose: () => void; quick: ReturnType<typeof useQuickActions> }) {
  const { t: translate } = useTranslation();
  const t = (key: string, fallback: string, params?: Record<string, string | number>) => translate(`${NS}.${key}`, fallback, params ?? {});
  const [selected, setSelected] = useState<string[]>(() => quick.pinned.map((action) => action.id));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) => setSelected((current) => current.includes(id) ? current.filter((value) => value !== id) : current.length >= MAX_PINS ? current : [...current, id]);
  const byId = new Map(quick.available.map((action) => [action.id, action]));
  const chosen = selected.map((id) => byId.get(id)).filter((action): action is QuickAction => Boolean(action));
  const full = selected.length >= MAX_PINS;

  async function save(ids: string[]) {
    setBusy(true);
    setError("");
    try {
      await quick.save(ids);
      onClose();
    } catch (cause) {
      setError(userErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const status: FootStatusValue = error ? { tone: "failed", text: error }
    : busy ? { tone: "loading", text: t("saving", "Saving your quick actions…") }
    : full ? { tone: "warn", text: t("footFull", "You have pinned the most allowed ({max}). Remove one to pick another.", { max: MAX_PINS }) }
    : selected.length === 0 ? { tone: "idle", text: t("footEmpty", "Nothing is pinned; the + menu will only offer Customise.") }
    : { tone: "ready", text: t("footReady", "{count, plural, one {# action} other {# actions}} will appear in the + menu and on your dashboard, in this order.", { count: selected.length }) };

  return (
    <KitDialog archetype="form" open={open} onClose={onClose} labelledBy={TITLE_ID} busy={busy}>
      <DialogFrame
        as="div" titleId={TITLE_ID} icon={Pin} hue={2}
        title={t("customiseTitle", "Customise quick actions")}
        subtitle={t("customiseDescription", "Choose up to {max}. They appear in the + menu and on your dashboard, in the order you pick them.", { max: MAX_PINS })}
        onClose={onClose} closeLabel={t("close", "Close")} closeDisabled={busy}
        status={status}
        actions={<>
          <DialogButton variant="ghost" disabled={busy} onClick={() => void save([...DEFAULT_PINS[quick.persona]].filter((id) => quick.available.some((action) => action.id === id)))}>{t("useDefaults", "Use my role's defaults")}</DialogButton>
          <DialogButton onClick={onClose} disabled={busy}>{t("cancel", "Cancel")}</DialogButton>
          <DialogButton variant="primary" intent="success" icon={Save} busy={busy} onClick={() => void save(selected)}>{t("save", "Save")}</DialogButton>
        </>}
      >
        <DialogBody asideLabel={t("previewLabel", "Preview of your quick actions")} aside={
          <>
            <SummaryHeadline eyebrow={t("pinnedEyebrow", "Pinned")} value={selected.length} unit={t("ofMax", "of {max}", { max: MAX_PINS })}
              pill={full ? <Pill tone="warn">{t("full", "Full")}</Pill> : <Pill tone="ok">{t("slotsLeft", "{count, plural, one {# slot left} other {# slots left}}", { count: MAX_PINS - selected.length })}</Pill>} />
            <Meter value={selected.length / MAX_PINS} label={t("meterLabel", "Pinned actions")} valueText={t("chosen", "{count} of {max} chosen", { count: selected.length, max: MAX_PINS })} tone={full ? "warn" : undefined} />
            <Eyebrow>{t("orderHeading", "Order in the + menu")}</Eyebrow>
            {chosen.length === 0 ? (
              <EmptyState icon={Pin} title={t("nothingPinned", "Nothing pinned yet.")} body={t("emptyBody", "Pick actions on the left; they line up here in the order you choose them.")} />
            ) : (
              <ol className={styles.order} aria-label={t("orderHeading", "Order in the + menu")}>
                {chosen.map((action, index) => (
                  <li key={action.id} className={styles.orderItem}>
                    <span className={styles.orderNum} aria-hidden="true">{index + 1}</span>
                    <action.icon size={16} aria-hidden="true" className={styles.orderIcon} />
                    <span className={styles.orderLabel} title={action.label}>{action.label}</span>
                  </li>
                ))}
              </ol>
            )}
          </>
        }>
          {error ? <InlineError message={error} /> : null}
          <DialogSection id="quick-actions-pick" step={1} done={selected.length > 0} title={t("pickHeading", "Choose your actions")}
            description={t("pickHint", "Untick an action and pick it again to move it to the end.")}>
            {quick.available.length === 0 ? (
              <EmptyState icon={Pin} title={t("noneAvailable", "No actions are available for your role.")} />
            ) : (
              <ul className={styles.grid} aria-labelledby="quick-actions-pick">
                {quick.available.map((action, index) => {
                  const position = selected.indexOf(action.id);
                  const picked = position >= 0;
                  const disabled = !picked && full;
                  return (
                    <li key={action.id}>
                      <label className={styles.card} data-selected={picked} data-disabled={disabled || undefined} data-hue={(index % HUES) + 1}>
                        <input type="checkbox" checked={picked} disabled={disabled || busy} onChange={() => toggle(action.id)} />
                        <span className={styles.cardIcon} aria-hidden="true"><action.icon size={18} /></span>
                        <span className={styles.cardLabel} title={action.label}>{action.label}</span>
                        <span className={styles.cardMark} aria-hidden={!picked} aria-label={picked ? t("position", "Position {position}", { position: position + 1 }) : undefined}>
                          {picked ? position + 1 : <Check size={13} strokeWidth={3} aria-hidden="true" />}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
