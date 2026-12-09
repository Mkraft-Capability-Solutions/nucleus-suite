"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "@/context/I18nContext";
import type { ActionDraft } from "@/lib/ai/nucleus-catalog";
import styles from "./DraftCard.module.css";

type Props = {
  draft: ActionDraft | null;
  result: string | null;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
};

/**
 * The human-in-the-loop step for assistant actions: what the assistant prepared, field by field,
 * with Confirm and Cancel. Nothing is written until Confirm; the server re-validates and enforces RBAC.
 */
export function DraftCard({ draft, result, onConfirm, onCancel }: Props) {
  const { t } = useTranslation() as { t: (key: string, fallback: string, params?: Record<string, unknown>) => string };
  const [busy, setBusy] = useState(false);
  // Show the employee by name and code, not by internal id (read under the viewer's own permissions).
  const employeeId = draft?.fields.find((field) => field.name === "employeeId")?.value;
  const [employeeLabel, setEmployeeLabel] = useState<{ id: string; label: string } | null>(null);
  useEffect(() => {
    if (typeof employeeId !== "string" || !/^[0-9a-f-]{36}$/i.test(employeeId)) return;
    const controller = new AbortController();
    fetch(`/api/v1/employees/${encodeURIComponent(employeeId)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => (response.ok ? ((await response.json()) as { data?: { core?: { firstName?: string; lastName?: string; employeeCode?: string } } }) : null))
      .then((payload) => {
        const core = payload?.data?.core;
        const name = [core?.firstName, core?.lastName].filter(Boolean).join(" ");
        if (name) setEmployeeLabel({ id: employeeId, label: core?.employeeCode ? `${name} (${core.employeeCode})` : name });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [employeeId]);
  if (!draft && !result) return null;
  if (!draft) return <p className={styles.result} role="status">{result}</p>;
  const title = t(`assistant.volt_action_${draft.action.name}`, t(`components.AI.DraftCard.action_${draft.action.name}`, draft.action.summary));
  return (
    <section className={styles.card} aria-label={t("components.AI.DraftCard", "aria_label")}>
      <header className={styles.head}>
        <span className={styles.badge}>{t("components.AI.DraftCard", "text_draft")}</span>
        <h3 className={styles.title}>{title}</h3>
      </header>
      <dl className={styles.fields}>
        {draft.fields.map((field) => (
          <div key={field.name} className={styles.row}>
            <dt>{t(`assistant.volt_field_${field.name}`, field.label)}</dt>
            <dd>{field.name === "employeeId" && employeeLabel?.id === field.value ? employeeLabel.label : String(field.value)}</dd>
          </div>
        ))}
      </dl>
      <p className={styles.note}>{t("components.AI.DraftCard", "text_note")}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={onCancel} disabled={busy}>{t("components.AI.DraftCard", "text_cancel")}</button>
        <button type="button" className={styles.primary} disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>
          {busy ? t("components.AI.DraftCard", "text_submitting") : t("components.AI.DraftCard", "text_confirm")}
        </button>
      </div>
    </section>
  );
}

export default DraftCard;
