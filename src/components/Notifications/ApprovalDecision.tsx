"use client";

import { useId, useState } from "react";
import { useHRMS } from "@/context/HRMSContext";
import { useTranslation } from "@/context/I18nContext";
import { decisionRequirement, type ApprovalItem, type DecisionField } from "./model";
import { humanise, useDrawerT } from "./i18n";
import type { useNotificationFeed } from "./useNotificationFeed";
import { FilledFieldFrame } from "@/components/Common/FilledField";
import styles from "./NotificationDrawer.module.css";

/**
 * Approve / Reject (and any other approval transition the server offers) for one queue item, with the
 * reason and any reference the API requires. One Idempotency-Key per logical decision, reused when the same
 * decision is retried; If-Match carries the item's version. The card leaves the list only on success.
 * Decisions that need a person or a condition chosen are made on the record's own screen (`onOpen`).
 */

type Feed = ReturnType<typeof useNotificationFeed>;
type Draft = { action: string; reason: string; extra: Partial<Record<DecisionField, string>>; key: string; keyFor: string; submitting: boolean; error: string | null };

const MAX_REASON = 1000;
const MAX_REFERENCE = 120;
const POSITIVE = new Set(["approve", "resolve", "assign", "activate", "publish", "finalize", "reimburse", "complete", "allocate", "restore", "verify", "release", "accept", "file"]);
const NEGATIVE = new Set(["reject", "retire", "withdraw", "cancel_holiday"]);
const SHARED_NS = "components.Dashboard.Views.HROpsConsole";
const FIELD_LABELS: Record<DecisionField, [string, string]> = {
  paymentReference: ["field_paymentReference_label", "Payment reference"],
  acknowledgementReference: ["field_acknowledgementReference_label", "Filing acknowledgement reference"],
};

export default function ApprovalDecision({ approval, feed, announce, onOpen }: {
  approval: ApprovalItem; feed: Feed; announce: (text: string) => void; onOpen: (() => void) | null;
}) {
  const { t } = useDrawerT();
  const { t: rawT } = useTranslation() as unknown as { t: (key: string, fallback?: string) => string };
  const { showToast } = useHRMS() as { showToast?: (title: string, message: string, type?: string) => void };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [recorded, setRecorded] = useState<string | null>(null);
  const inputId = useId();

  const actionLabel = (action: string) => t(`action_${action}`, rawT(`${SHARED_NS}.text_action_${action}`, humanise(action)));
  const requirement = draft ? decisionRequirement(approval.resource, draft.action) : null;
  const minReason = requirement?.kind === "inline" ? requirement.minReason : 0;
  const fields = requirement?.kind === "inline" ? requirement.fields : [];
  const complete = (current: Draft) => current.reason.trim().length >= minReason && fields.every((field) => (current.extra[field] ?? "").trim() !== "");

  const submit = async (current: Draft) => {
    const reason = current.reason.trim();
    if (reason.length < minReason) {
      setDraft({ ...current, error: t("reason_required", "Give a reason of at least {min} characters.", { min: minReason }) });
      return;
    }
    if (!complete(current)) {
      setDraft({ ...current, error: t("reference_required", "Fill in every field marked *.") });
      return;
    }
    const extra = Object.fromEntries(fields.map((field) => [field, (current.extra[field] ?? "").trim()]));
    const signature = JSON.stringify([current.action, reason, extra]);
    const key = current.keyFor === "" || current.keyFor === signature ? current.key : crypto.randomUUID();
    setDraft({ ...current, key, keyFor: signature, submitting: true, error: null });
    const result = await feed.decide(approval, current.action, reason, key, extra);
    if (result.ok) {
      const body = t("decision_recorded_body", "{action}: {title}", { action: actionLabel(current.action), title: approval.title });
      setDraft(null);
      setRecorded(body);
      announce(body);
      showToast?.(t("decision_recorded", "Decision recorded"), body, "success");
      return;
    }
    const message = result.network
      ? t("decision_network", "The server could not be reached. Try again; the same request will not be applied twice.")
      : result.message || t("decision_failed", "The decision could not be recorded.");
    setDraft((d) => (d ? { ...d, submitting: false, error: message } : d));
  };

  if (recorded) return <p className={`${styles.feedback} ${styles.feedbackOk}`} role="status">{recorded}</p>;
  if (approval.actions.length === 0) return <span className={styles.meta}>{t("no_actions", "No decision available")}</span>;

  return (
    <>
      <div className={styles.actions}>
        {approval.actions.map((action) => (
          <button data-intent={POSITIVE.has(action) ? "success" : NEGATIVE.has(action) ? "danger" : undefined}
            key={action}
            type="button"
            className={`${styles.actionBtn} ${POSITIVE.has(action) ? styles.actionPositive : NEGATIVE.has(action) ? styles.actionNegative : ""}`}
            aria-pressed={draft?.action === action}
            aria-expanded={draft?.action === action}
            disabled={draft?.submitting === true}
            onClick={() => setDraft((d) => (d && d.action === action ? d : { action, reason: "", extra: {}, key: crypto.randomUUID(), keyFor: "", submitting: false, error: null }))}
          >
            {actionLabel(action)}
          </button>
        ))}
      </div>
      {draft && requirement?.kind === "screen" && (
        <div className={styles.decision} role="group" aria-label={actionLabel(draft.action)}>
          <p className={styles.feedback}>{t("decision_on_screen", "“{action}” needs more details than a reason. Make this decision on the record's screen.", { action: actionLabel(draft.action) })}</p>
          <div className={styles.actions}>
            {onOpen && <button data-intent="primary" type="button" className={`${styles.actionBtn} ${styles.actionPrimary}`} onClick={onOpen}>{t("action_open_record", "Open the record")}</button>}
            <button type="button" className={styles.actionBtn} onClick={() => setDraft(null)}>{t("cancel", "Cancel")}</button>
          </div>
        </div>
      )}
      {draft && requirement?.kind === "inline" && (
        <form className={styles.decision} noValidate onSubmit={(event) => { event.preventDefault(); void submit(draft); }}>
          <FilledFieldFrame id={inputId} required label={t("reason_field", "Reason for “{action}”", { action: actionLabel(draft.action) })}
            hint={t("reason_hint", "At least {min} characters.", { min: minReason })} describedBy={draft.error ? `${inputId}-error` : undefined}>
            {(control) => (
              <input
                {...control}
                aria-invalid={draft.error !== null && draft.reason.trim().length < minReason}
                aria-describedby={`${inputId}-hint${draft.error ? ` ${inputId}-error` : ""}`}
                value={draft.reason}
                minLength={minReason}
                maxLength={MAX_REASON}
                disabled={draft.submitting}
                onChange={(event) => { const reason = event.target.value; setDraft((d) => (d ? { ...d, reason, error: null } : d)); }}
                autoFocus
              />
            )}
          </FilledFieldFrame>
          {fields.map((field) => (
            <FilledFieldFrame key={field} id={`${inputId}-${field}`} required label={t(FIELD_LABELS[field][0], FIELD_LABELS[field][1])}>
              {(control) => (
                <input
                  {...control}
                  value={draft.extra[field] ?? ""}
                  maxLength={MAX_REFERENCE}
                  aria-invalid={draft.error !== null && (draft.extra[field] ?? "").trim() === ""}
                  disabled={draft.submitting}
                  onChange={(event) => { const value = event.target.value; setDraft((d) => (d ? { ...d, extra: { ...d.extra, [field]: value }, error: null } : d)); }}
                />
              )}
            </FilledFieldFrame>
          ))}
          {draft.error && <p id={`${inputId}-error`} className={styles.fieldError} role="alert">{draft.error}</p>}
          <div className={styles.actions}>
            <button data-intent={POSITIVE.has(draft.action) ? "success" : NEGATIVE.has(draft.action) ? "danger" : "primary"} type="submit" className={`${styles.actionBtn} ${styles.actionPrimary}`} disabled={draft.submitting || !complete(draft)}>
              {draft.submitting ? t("submitting", "Recording…") : t("confirm", "Confirm")}
            </button>
            <button type="button" className={styles.actionBtn} disabled={draft.submitting} onClick={() => setDraft(null)}>{t("cancel", "Cancel")}</button>
          </div>
        </form>
      )}
    </>
  );
}
