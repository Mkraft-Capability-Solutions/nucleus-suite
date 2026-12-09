"use client";

import { useId } from "react";
import { ShieldCheck } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, KitDialog } from "@/components/ui/dialog-kit";
import { useT } from "@/components/Workspace/admin/AdminParts";
import RoleAccessPanel from "@/components/Workspace/admin/RoleAccessPanel";

/**
 * Quick access-control dialog opened from the settings menu: the same role panel as the
 * Access Control Studio (select or create a role, grant pages / cards / actions, preview).
 * Every change is saved through /api/v1/roles/** before the dialog reflects it.
 * Kit "viewer" (90% × 90%): the role list and the role editor need the room of a studio.
 */

const NS = "components.Dashboard.Modals.AccessControlModal";

export default function AccessControlModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const t = useT();
  const titleId = useId();

  return (
    <KitDialog archetype="viewer" open={isOpen} onClose={onClose} labelledBy={titleId}>
      {isOpen ? (
        <DialogFrame
          as="div"
          titleId={titleId}
          title={t(`${NS}.text_title`, "Access Control & Permissions")}
          subtitle={t(`${NS}.text_subtitle`, "Choose or create a role, grant pages, dashboard cards and actions, and preview what it sees.")}
          icon={ShieldCheck}
          hue={6}
          onClose={onClose}
          closeLabel={t(`${NS}.text_close`, "Close access control")}
          status={{ tone: "idle", text: t(`${NS}.text_footer`, "Saved changes apply to members on their next request.") }}
          actions={<DialogButton variant="primary" onClick={onClose}>{t(`${NS}.text_done`, "Done")}</DialogButton>}
        >
          <DialogBody>
            <RoleAccessPanel />
          </DialogBody>
        </DialogFrame>
      ) : null}
    </KitDialog>
  );
}
