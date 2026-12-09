"use client";

import type { FormEventHandler, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { DialogBody, DialogFrame, KitDialog, type DialogArchetype, type DialogHue, type DialogTone, type FootStatusValue } from "@/components/ui/dialog-kit";

type Props = {
  id: string;
  archetype: DialogArchetype;
  icon: LucideIcon;
  tone?: DialogTone;
  hue?: DialogHue;
  title: string;
  subtitle?: string;
  headerExtra?: ReactNode;
  closeLabel: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  status: FootStatusValue;
  actions: ReactNode;
  aside?: ReactNode;
  asideLabel?: string;
  children: ReactNode;
};

/**
 * Kit popup for the internal mobility forms: the archetype fixes the size (review panel, confirm card or form card);
 * the kit handles the backdrop, Escape, focus trap and focus restore. Nothing closes while busy.
 */
export default function Dialog({ id, archetype, icon, tone, hue, title, subtitle, headerExtra, closeLabel, busy, onClose, onSubmit, status, actions, aside, asideLabel, children }: Props) {
  return (
    <KitDialog archetype={archetype} open onClose={onClose} labelledBy={`${id}-title`} busy={busy}>
      <DialogFrame onSubmit={onSubmit} titleId={`${id}-title`} icon={icon} tone={tone} hue={hue} title={title} subtitle={subtitle} headerExtra={headerExtra}
        onClose={onClose} closeLabel={closeLabel} closeDisabled={busy} status={status} actions={actions}>
        <DialogBody aside={aside} asideLabel={asideLabel}>{children}</DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
