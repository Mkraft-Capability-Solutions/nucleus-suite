"use client";

import type { ReactNode } from "react";
import { FilledFieldFrame, type FilledControlProps } from "@/components/Common/FilledField";
import { AppModal } from "@/components/ui/overlay/AppOverlay";
import { isFilledValue, type ProgressItem } from "@/core/form-engine/form-progress";
import type { ActionField, ActionFiles, ActionValues, Label } from "@/lib/action-registry";
import ActionReferenceSelect from "./ActionReferenceSelect";

/** Field kinds whose control always shows a value format, so the label stays floated. */
const FLOATED_KINDS: ReadonlySet<ActionField["kind"]> = new Set<ActionField["kind"]>(["select", "reference", "file", "date", "month", "time"]);

/**
 * The kit "form" container for workspace actions. Same size and close rules as KitDialog archetype="form"
 * (no close on backdrop click or while busy), plus `disableEnforceFocus` while the shared photo editor (a
 * separate base-ui dialog) is open on top — KitDialog does not expose that MUI prop, so it is built here.
 */
export function ActionFormShell({ open, busy, editorOpen, labelledBy, onClose, children }: {
  open: boolean; busy: boolean; editorOpen: boolean; labelledBy: string; onClose: () => void; children: ReactNode;
}) {
  return (
    <AppModal size="form" open={open} disableEnforceFocus={editorOpen} aria-labelledby={labelledBy}
      onClose={(_event, reason) => { if (busy || editorOpen || reason === "backdropClick") return; onClose(); }}>
      {children}
    </AppModal>
  );
}

/** Summary rows for the live aside: select labels and reference names, file names, masked secrets. */
export function actionProgressItems(fields: ReadonlyArray<ActionField>, values: ActionValues, files: ActionFiles, refLabels: Record<string, string>, errors: Record<string, string>, L: (label: Label) => string, available: boolean): ProgressItem[] {
  return fields.map((field) => {
    const value = values[field.key] ?? "";
    const filled = field.kind === "file" ? Boolean(files[field.key]) : isFilledValue(value);
    const option = field.options?.find((entry) => entry.value === value);
    const display = !filled ? "" : field.kind === "password" ? "••••••" : field.kind === "file" ? files[field.key]?.name ?? value
      : field.kind === "reference" ? refLabels[field.key] || value : option ? L(option.label) : value;
    return { key: field.key, label: L(field.label), required: Boolean(field.required), filled, display, error: errors[field.key], skipped: !available || Boolean(field.unsupported) || field.readOnly };
  });
}

export function ActionFieldControl({ field, control, disabled, value, selectLabel, optionLabel, onValue, onFile }: {
  field: ActionField;
  control: FilledControlProps;
  disabled: boolean;
  value: string;
  selectLabel: string;
  optionLabel: (label: Label) => string;
  onValue: (value: string, label?: string) => void;
  onFile: (file: File | undefined, input: HTMLInputElement) => void;
}) {
  const common = { ...control, name: field.key, disabled };
  switch (field.kind) {
    case "textarea": return <textarea {...common} rows={3} maxLength={field.maxLength} value={value} onChange={(e) => onValue(e.target.value)} />;
    case "select": {
      const { placeholder: _placeholder, ...selectProps } = common;
      return (
        <select {...selectProps} value={value} onChange={(e) => onValue(e.target.value)}>
          <option value="">{selectLabel}</option>
          {(field.options ?? []).map((option) => <option key={option.value} value={option.value}>{optionLabel(option.label)}</option>)}
        </select>
      );
    }
    case "reference": return field.source ? <ActionReferenceSelect id={control.id} className={control.className} source={field.source} value={value} required={control.required} disabled={disabled} invalid={Boolean(control["aria-invalid"])} describedBy={control["aria-describedby"]} onChange={(next, label) => onValue(next, label)} /> : null;
    case "file": return <input {...common} type="file" accept={field.accept} onChange={(e) => onFile(e.target.files?.[0], e.target)} />;
    default: return <input {...common} type={field.kind} min={field.min} max={field.max} step={field.step} maxLength={field.maxLength} value={value} onChange={(e) => onValue(e.target.value)} />;
  }
}

export function ActionFieldFrame({ field, label, required, error, hint, children }: {
  field: ActionField; label: string; required: boolean; error?: string; hint?: string; children: (control: FilledControlProps) => ReactNode;
}) {
  return (
    <FilledFieldFrame id={`action-field-${field.key}`} label={label} required={required} floated={FLOATED_KINDS.has(field.kind)} error={error} hint={hint}>
      {children}
    </FilledFieldFrame>
  );
}
