"use client";

import { useId, type ReactNode } from "react";
import { CircleHelp, TriangleAlert } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, KitDialog } from "@/components/ui/dialog-kit";
import { useT } from "@/hooks/useT";
import theme from "../theme.module.css";

const NS = "design.redesign.ui.ConfirmDialog";

/**
 * Yes/no confirmation on the dialog kit "confirm" archetype (small card; bottom sheet on phones). The caller's
 * children say what happens (and may hold a reason field, so they keep the redesign token scope); a danger tone
 * colours the header and the confirm button and the footer asks the person to check before continuing.
 */
export function ConfirmDialog({ open, title, children, confirmLabel, cancelLabel, tone = "primary", onConfirm, onCancel }: {
  open: boolean; title: string; children: ReactNode; confirmLabel: string; cancelLabel?: string; tone?: "primary" | "danger"; onConfirm: () => void; onCancel: () => void;
}) {
  const { t } = useT();
  const titleId = useId();
  const danger = tone === "danger";
  return (
    <KitDialog archetype="confirm" open={open} onClose={onCancel} labelledBy={titleId}>
      <DialogFrame
        as="div"
        titleId={titleId}
        title={title}
        icon={danger ? TriangleAlert : CircleHelp}
        tone={danger ? "danger" : "info"}
        onClose={onCancel}
        closeLabel={t(`${NS}.close`, "Close")}
        status={danger
          ? { tone: "warn", text: t(`${NS}.foot_danger`, "Check the details above before you continue.") }
          : { tone: "idle", text: t(`${NS}.foot_confirm`, "Confirm to continue, or cancel to go back.") }}
        actions={(
          <>
            <DialogButton onClick={onCancel}>{cancelLabel ?? t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton variant="primary" intent={danger ? "danger" : "primary"} onClick={onConfirm}>{confirmLabel}</DialogButton>
          </>
        )}
      >
        <DialogBody>
          <div className={theme.scope}>{children}</div>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
