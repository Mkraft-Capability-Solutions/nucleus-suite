"use client";

import { Briefcase } from "lucide-react";
import { CheckList, Eyebrow, Pill, SkeletonStack, type CheckItem } from "@/components/ui/dialog-kit";
import type { Employee, Translate } from "../workspaceHttp";
import type { RequisitionGate, RequisitionRegister } from "./types";
import type { RequisitionForm } from "./requisition-rules";
import { NS } from "./useRecruitmentData";
import styles from "./RequisitionWizard.module.css";

export type QuotaPreview = { status: "idle" } | { status: "loading" } | { status: "error"; message: string } | { status: "ready"; value: NonNullable<RequisitionRegister["preview"]> };

function personName(person: Employee | undefined): string | null {
  if (!person) return null;
  return [person.firstName, person.lastName].filter(Boolean).join(" ").trim() || null;
}

/** Server quota verdict as checks: allowed / blocked, warnings, and why it could not be checked. */
export function quotaChecks(gate: RequisitionGate, headline: { label: string; detail: string }): CheckItem[] {
  const items: CheckItem[] = [{ id: "headroom", severity: gate.allowed ? "ok" : "block", text: `${headline.label} — ${headline.detail}` }];
  if (gate.message) items.push({ id: "gate", severity: gate.allowed ? "info" : "block", text: gate.message });
  if (!gate.checked && gate.uncheckedReason) items.push({ id: "unchecked", severity: "warn", text: gate.uncheckedReason });
  gate.warnings.forEach((warning, index) => items.push({ id: `warn-${index}`, severity: "warn", text: warning }));
  return items;
}

/**
 * Live summary of the create-requisition wizard: a card showing the requisition as it will appear in the register
 * (built only from what was entered) and the server's quota check (GET /api/v1/requisition-register preview).
 */
export function RequisitionSummary({ t, form, register, people, quota, locale }: {
  t: Translate; form: RequisitionForm; register: RequisitionRegister; people: Employee[]; quota: QuotaPreview; locale: string | undefined;
}) {
  const department = register.departments.find((d) => d.id === form.departmentId)?.name ?? null;
  const manager = personName(people.find((p) => p.id === form.hiringManagerEmployeeId));
  const budget = Number(form.budget);
  const positions = Number(form.positions);
  const pending = t(`${NS}.text_card_pending`, "Not entered yet");
  return (
    <>
      <Eyebrow>{t(`${NS}.text_card_preview`, "Requisition preview")}</Eyebrow>
      <article className={styles.card} data-type={form.requisitionType}>
        <div className={styles.cardTop}>
          <span className={styles.cardIcon} aria-hidden="true"><Briefcase size={18} /></span>
          <Pill hue={form.requisitionType === "addition" ? 3 : 5}>{form.requisitionType === "addition" ? t(`${NS}.text_type_addition`, "Addition") : t(`${NS}.text_type_replacement`, "Replacement")}</Pill>
        </div>
        <p className={styles.cardTitle} data-empty={!form.title.trim() || undefined}>{form.title.trim() || t(`${NS}.text_card_untitled`, "Job title")}</p>
        <p className={styles.cardMeta}>{[department, form.designation.trim() || null].filter(Boolean).join(" · ") || pending}</p>
        <dl className={styles.cardFacts}>
          <div><dt>{t(`${NS}.text_positions`, "Positions")}</dt><dd>{Number.isInteger(positions) && positions > 0 ? new Intl.NumberFormat(locale || undefined).format(positions) : pending}</dd></div>
          <div><dt>{t(`${NS}.text_budget`, "Budget (annual CTC)")}</dt><dd>{Number.isFinite(budget) && budget > 0 ? new Intl.NumberFormat(locale || undefined, { maximumFractionDigits: 0 }).format(budget) : pending}</dd></div>
          <div><dt>{t(`${NS}.text_hiring_manager`, "Hiring manager")}</dt><dd>{manager ?? pending}</dd></div>
        </dl>
      </article>
      <Eyebrow>{t(`${NS}.text_quota_heading`, "Sanctioned quota check")}</Eyebrow>
      <div aria-live="polite">
        {quota.status === "idle" && <CheckList items={[{ id: "needs", severity: "info", text: t(`${NS}.text_preview_needs`, "Enter the department and designation (or the vacated code) to check the quota.") }]} />}
        {quota.status === "loading" && <SkeletonStack shapes={["line", "line"]} label={t(`${NS}.text_checking_quota`, "Checking the quota…")} />}
        {quota.status === "error" && <CheckList items={[{ id: "error", severity: "warn", text: quota.message }]} />}
        {quota.status === "ready" && <CheckList items={quotaChecks(quota.value.gate, quota.value.headroom)} label={t(`${NS}.text_quota_heading`, "Sanctioned quota check")} />}
      </div>
    </>
  );
}
