"use client";

import { useState, type FormEvent } from "react";
import { BellRing, Check } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import type { FlagRule, FlagRuleKey } from "@/lib/employee-flags";
import {
  Callout, CheckList, DialogBody, DialogButton, DialogFrame, FactList, InlineError, KitDialog, SummaryHeadline, type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { userErrorMessage } from "@/lib/errors/user-message";
import { formatDateTime } from "../data";
import { FLAGS_NS, RuleCard, ruleSummary, type FlagsTranslate } from "./RuleCard";
import styles from "./RulesDialog.module.css";

/**
 * The warning and alert rules (form popup): one card per rule with its windows, and a live summary of what is on, what
 * is wrong and when the rules last changed. Administrators save with PUT /api/v1/employee-flags/rules; everyone else
 * sees the same rules read-only.
 */
export function RulesDialog({ rules, updatedAt, canManage, onClose, onSaved }: { rules: FlagRule[]; updatedAt: string | null; canManage: boolean; onClose: () => void; onSaved: () => void }) {
  const { t: rawT, locale } = useTranslation();
  const t = rawT as unknown as FlagsTranslate;
  const [draft, setDraft] = useState<FlagRule[]>(rules);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const update = (key: FlagRuleKey, change: Partial<FlagRule>) => {
    setError(null);
    setDraft((current) => current.map((rule) => (rule.key === key ? { ...rule, ...change, settings: { ...rule.settings, ...(change.settings ?? {}) } } : rule)));
  };
  const invalid = draft.filter((rule) => rule.alertDays > rule.warningDays);
  const enabled = draft.filter((rule) => rule.enabled).length;
  const changed = JSON.stringify(draft) !== JSON.stringify(rules);
  const label = (rule: FlagRule) => t(FLAGS_NS, `rule_${rule.key}_label`);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || saving) return;
    const first = invalid[0];
    if (first) {
      document.getElementById(`rule-${first.key}-alert`)?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/employee-flags/rules", { method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rules: draft }) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error?.details?.[0]?.issue ?? body?.error?.message ?? t(FLAGS_NS, "save_failed"));
      onSaved();
    } catch (cause) {
      setError(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const checks: CheckItem[] = [
    ...invalid.map((rule): CheckItem => ({ id: `bad-${rule.key}`, severity: "block", text: t(FLAGS_NS, "check_invalid", { name: label(rule) }) })),
    ...(invalid.length === 0 ? [{ id: "valid", severity: "ok" as const, text: t(FLAGS_NS, "check_valid") }] : []),
    ...(draft.length > enabled ? [{ id: "off", severity: "info" as const, text: t(FLAGS_NS, "check_off", { count: draft.length - enabled }) }] : []),
  ];
  const status: FootStatusValue = error ? { tone: "failed", text: error }
    : !canManage ? { tone: "idle", text: t(FLAGS_NS, "admin_only") }
      : invalid.length ? { tone: "block", text: t(FLAGS_NS, "foot_invalid") }
        : changed ? { tone: "ready", text: t(FLAGS_NS, "foot_ready") }
          : { tone: "idle", text: t(FLAGS_NS, "foot_unchanged") };

  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy="flag-rules-title" busy={saving}>
      <DialogFrame titleId="flag-rules-title" icon={BellRing} tone="warn" title={t(FLAGS_NS, canManage ? "drawer_title_manage" : "drawer_title_view")}
        subtitle={t(FLAGS_NS, "drawer_description")} onSubmit={(event) => void save(event)} onClose={onClose} closeLabel={t(FLAGS_NS, "close")} closeDisabled={saving} status={status}
        actions={canManage ? (
          <>
            <DialogButton onClick={onClose} disabled={saving}>{t(FLAGS_NS, "cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Check} busy={saving} disabled={invalid.length > 0 || !changed}>{t(FLAGS_NS, "save_rules")}</DialogButton>
          </>
        ) : <DialogButton onClick={onClose}>{t(FLAGS_NS, "close")}</DialogButton>}>
        <DialogBody asideLabel={t(FLAGS_NS, "summary_label")}
          aside={(
            <>
              <SummaryHeadline eyebrow={t(FLAGS_NS, "summary_eyebrow")} value={String(enabled)} unit={t(FLAGS_NS, "summary_unit", { total: draft.length })}
                caption={updatedAt ? t(FLAGS_NS, "summary_updated", { date: formatDateTime(updatedAt, locale) }) : t(FLAGS_NS, "summary_never")} />
              <CheckList label={t(FLAGS_NS, "checks_label")} items={checks} />
              <FactList label={t(FLAGS_NS, "summary_label")} items={draft.map((rule) => ({ id: rule.key, label: label(rule), value: ruleSummary(t, rule), tone: rule.enabled ? undefined : "muted" }))} />
            </>
          )}>
          {!canManage && <Callout tone="info">{t(FLAGS_NS, "admin_only")}</Callout>}
          {error && <InlineError message={error} />}
          <div className={styles.rules}>
            {draft.map((rule) => <RuleCard key={rule.key} t={t} rule={rule} canManage={canManage} onChange={update} />)}
          </div>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
