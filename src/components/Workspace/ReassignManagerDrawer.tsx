"use client";

import { useState } from "react";
import { UserCog } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { FilledField } from "@/components/Common/FilledField";
import { DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, PersonChip, type FootStatusValue } from "@/components/ui/dialog-kit";

const NS = "components.Workspace.PeopleCoreView";
const TITLE_ID = "reassign-manager-title";

export type ReassignPerson = { id: string; name: string; role?: string; dept?: string; manager?: string; details?: { id?: string; managerEmployeeId?: string | null } };
type ShowToast = (title: string, message: string, tone: string) => void;

/**
 * Change who an employee reports to (kit "review" side panel next to the directory): who, their current manager,
 * the new one, and a sentence saying what confirming does. PATCH /api/v1/people/:id { managerEmployeeId }.
 */
export default function ReassignManagerDrawer({ target, managerOptions, onClose, onReassigned, showToast }: {
  target: ReassignPerson;
  managerOptions: ReadonlyArray<ReassignPerson>;
  onClose: () => void;
  /** Called after the server accepted the change, with the new manager's display name. */
  onReassigned: (managerName: string) => void;
  showToast: ShowToast;
}) {
  const { t, locale } = useTranslation();
  const L = (key: string, fallback: string, params?: Record<string, string | number>) => t(`${NS}.${key}`, fallback, params ?? {});
  const [managerId, setManagerId] = useState(target.details?.managerEmployeeId || "");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const noManager = L("text_no_manager", "No reporting manager");
  const options = managerOptions.filter((employee) => employee.details?.id && employee.details.id !== target.details?.id);
  const chosen = options.find((employee) => employee.details?.id === managerId);
  const newName = chosen?.name || noManager;
  const currentName = target.manager || noManager;
  const unchanged = (target.details?.managerEmployeeId || "") === managerId;
  const close = () => { if (!busy) onClose(); };

  const confirm = async () => {
    const id = target.details?.id;
    if (!id || busy) return;
    setBusy(true);
    setFailure(null);
    const response = await fetch(`/api/v1/people/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ managerEmployeeId: managerId || null }),
    }).catch(() => null);
    const payload = response ? await response.json().catch(() => null) as { error?: { message?: string } } | null : null;
    setBusy(false);
    if (!response || !response.ok) {
      const message = payload?.error?.message || L("text_reassign_failed", "The reporting manager could not be changed. Try again.");
      setFailure(message);
      showToast(L("text_reassign_failed_title", "Not reassigned"), message, "error");
      return;
    }
    onReassigned(newName);
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("nucleus:people-changed", { detail: { id } }));
    showToast(t(NS, "text_353f98aa9a"), t(NS, "text_2703bfa588", { value1: String(target.name), value2: newName }), "success");
    onClose();
  };

  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : busy ? { tone: "loading", text: L("text_reassign_saving", "Saving the new reporting line…") }
    : !target.details?.id ? { tone: "block", text: L("text_reassign_no_record", "This person has no saved employee record yet, so the manager cannot be changed here.") }
    : unchanged ? { tone: "idle", text: L("text_reassign_same", "Choose a different manager to change the reporting line.") }
    : { tone: "ready", text: managerId
      ? L("text_reassign_ready", "{name} will report to {manager}.", { name: target.name, manager: newName })
      : L("text_reassign_ready_none", "{name} will have no reporting manager.", { name: target.name }) };

  return (
    <KitDialog archetype="review" open onClose={close} labelledBy={TITLE_ID} busy={busy}>
      <DialogFrame
        as="div" titleId={TITLE_ID} icon={UserCog} hue={2}
        title={L("PeopleCoreView_text_77", "Reassign Reporting Manager")}
        subtitle={L("text_reassign_body", "Change the reporting manager of {name} ({role}).", { name: target.name, role: target.role || t("common.not_available", "Not available") })}
        onClose={close} closeLabel={L("text_close", "Close")} closeDisabled={busy}
        status={status}
        actions={<>
          <DialogButton onClick={close} disabled={busy}>{L("PeopleCoreView_text_84", "Cancel")}</DialogButton>
          <DialogButton variant="primary" intent="success" busy={busy} disabled={!target.details?.id || unchanged} onClick={() => void confirm()}>{L("PeopleCoreView_text_85", "Confirm Reassignment")}</DialogButton>
        </>}
      >
        <DialogBody>
          {failure ? <InlineError message={failure} /> : null}
          <DialogSection id="reassign-sec-who" icon={UserCog} hue={2} title={L("text_reassign_who", "Employee")}>
            <PersonChip label={L("text_reassign_who", "Employee")} name={target.name} meta={[target.role, target.dept]} locale={locale} />
          </DialogSection>
          <DialogSection id="reassign-sec-new" step={1} done={!unchanged} title={L("PeopleCoreView_text_81", "Select New Manager")}>
            <FilledField as="select" id="people-reassign-manager" label={L("text_reassign_manager", "Reporting manager")} value={managerId} disabled={busy} onChange={(event) => setManagerId(event.target.value)}>
              <option value="">{noManager}</option>
              {options.map((employee) => <option key={employee.details?.id} value={employee.details?.id}>{L("text_manager_option", "{name} · {role}", { name: employee.name, role: employee.role || t("common.not_available", "Not available") })}</option>)}
            </FilledField>
          </DialogSection>
          <DialogSection id="reassign-sec-change" step={2} done={!unchanged} title={L("text_reassign_change", "Reporting line")}>
            <FactList label={L("text_reassign_change", "Reporting line")} items={[
              { id: "current", label: L("text_reassign_current", "Current manager"), value: currentName, tone: "muted" },
              { id: "new", label: L("text_reassign_new", "New manager"), value: newName, tone: unchanged ? "muted" : "ok" },
            ]} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
