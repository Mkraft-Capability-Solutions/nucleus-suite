"use client";

import type { ReactNode } from "react";
import { AppDrawer, AppModal, type AppModalSize } from "@/components/ui/overlay/AppOverlay";

/**
 * The container for a kit popup, chosen by archetype so popups of one kind always open at the same size:
 *   form    → fixed card (lg width × form height)      wizard → 90% × 90%
 *   viewer  → 90% × 90%                                review → right side panel, full height
 *   confirm → small card
 * Phones: confirm is a bottom sheet; everything else is full screen.
 * Forms and wizards ignore backdrop clicks (typed input is never lost to a stray click); Escape and the close
 * button still close them. Nothing closes while `busy`.
 */
export type DialogArchetype = "form" | "wizard" | "review" | "confirm" | "viewer";

const MODAL_SIZE: Record<Exclude<DialogArchetype, "review">, AppModalSize> = {
  form: "form",
  wizard: "xl",
  viewer: "xl",
  confirm: "sm",
};

export function KitDialog({ archetype, open, onClose, labelledBy, describedBy, busy = false, children }: {
  archetype: DialogArchetype;
  open: boolean;
  onClose: () => void;
  /** id of the DialogFrame title. */
  labelledBy: string;
  describedBy?: string;
  busy?: boolean;
  children: ReactNode;
}) {
  const guardedClose = (_event: object, reason: "backdropClick" | "escapeKeyDown") => {
    if (busy) return;
    if (reason === "backdropClick" && (archetype === "form" || archetype === "wizard")) return;
    onClose();
  };
  if (archetype === "review") {
    return (
      <AppDrawer open={open} onClose={guardedClose} aria-labelledby={labelledBy} aria-describedby={describedBy}>
        {children}
      </AppDrawer>
    );
  }
  return (
    <AppModal size={MODAL_SIZE[archetype]} open={open} onClose={guardedClose} aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {children}
    </AppModal>
  );
}
