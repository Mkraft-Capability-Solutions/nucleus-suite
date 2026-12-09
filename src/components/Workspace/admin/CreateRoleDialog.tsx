"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ShieldPlus } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  CheckList, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, Eyebrow, FactList, InlineError, KitDialog, OptionalMark, Pill,
  SummaryHeadline, type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { send, useSubmitKey, type RoleView } from "./adminApi";
import { useT, useToast } from "./AdminParts";
import { useT as useLocale } from "@/hooks/useT";

const NS = "components.Workspace.CreateRoleDialog";
/** Mirrors createRoleSchema in src/server/access/role-admin.ts. */
const CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,62}$/;
const NAME_MAX = 120;
const CODE_MAX = 63;

function suggestCode(name: string): string {
  return name.trim().toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, CODE_MAX);
}

/**
 * Create a role (POST /api/v1/roles, Idempotency-Key per payload). Kit "form": name and code, then the role whose
 * actions it starts from; the summary shows the role that will be created, what it copies and the code checks.
 */
export default function CreateRoleDialog({ roles, onClose, onCreated }: {
  roles: RoleView[];
  onClose: () => void;
  onCreated: (role: RoleView) => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const count = (value: number) => new Intl.NumberFormat(locale).format(value);
  const toast = useToast();
  const submitKey = useSubmitKey();
  const titleId = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [codeTouched, setCodeTouched] = useState(false);
  const [copyFrom, setCopyFrom] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; code?: string; form?: string }>({});

  useEffect(() => { nameRef.current?.focus(); }, []);

  const effectiveCode = codeTouched ? code : suggestCode(name);
  const source = roles.find((role) => role.id === copyFrom) ?? null;
  const nameOk = name.trim() !== "" && name.trim().length <= NAME_MAX;
  const patternOk = CODE_PATTERN.test(effectiveCode);
  const codeTaken = roles.some((role) => role.code.toLowerCase() === effectiveCode);

  const validate = () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = t(`${NS}.err_name`, "A role name is required.");
    else if (name.trim().length > NAME_MAX) next.name = t(`${NS}.err_name_long`, "Use at most 120 characters.");
    if (!patternOk) next.code = t(`${NS}.err_code`, "Use 2-63 lowercase letters, digits, - or _.");
    else if (codeTaken) next.code = t(`${NS}.err_code_taken`, "A role with this code already exists.");
    setErrors(next);
    const first = next.name ? "name" : next.code ? "code" : null;
    if (first) document.getElementById(`${titleId}-${first}`)?.focus();
    return first === null;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !validate()) return;
    const body = { name: name.trim(), code: effectiveCode, ...(copyFrom ? { copyFromRoleId: copyFrom } : {}) };
    setBusy(true);
    const result = await send<RoleView>("/api/v1/roles", {
      method: "POST", body, idempotencyKey: submitKey.key(JSON.stringify(body)), fallback: t(`${NS}.err_failed`, "The role could not be created."),
    });
    setBusy(false);
    if (!result.ok) {
      const fieldIssue = result.error.details.find((detail) => detail.field === "code" || detail.field === "name");
      setErrors(fieldIssue ? { [fieldIssue.field]: result.error.message } : { form: result.error.message });
      return;
    }
    submitKey.done();
    toast(t(`${NS}.toast_title`, "Role created"), t(`${NS}.toast_body`, "{role} was created. Grant its access next.", { role: result.data.name }), "success");
    onCreated(result.data);
  };

  const checks: CheckItem[] = [
    { id: "name", severity: nameOk ? "ok" : "warn", text: nameOk ? t(`${NS}.check_name_ok`, "The role has a name.") : t(`${NS}.err_name`, "A role name is required.") },
    { id: "pattern", severity: effectiveCode === "" ? "warn" : patternOk ? "ok" : "block", text: patternOk ? t(`${NS}.check_code_ok`, "The code uses only lowercase letters, digits, - or _.") : t(`${NS}.err_code`, "Use 2-63 lowercase letters, digits, - or _.") },
    { id: "unique", severity: codeTaken ? "block" : "ok", text: codeTaken ? t(`${NS}.err_code_taken`, "A role with this code already exists.") : t(`${NS}.check_code_unique`, "No other role uses this code.") },
    { id: "fixed", severity: "info", text: t(`${NS}.code_help`, "A stable identifier; it cannot be changed later.") },
  ];
  const ready = nameOk && patternOk && !codeTaken;
  const status: FootStatusValue = errors.form
    ? { tone: "failed", text: errors.form }
    : busy
      ? { tone: "loading", text: t(`${NS}.creating`, "Creating…") }
      : !ready
        ? { tone: "idle", text: t(`${NS}.foot_idle`, "Name the role and check its code to create it.") }
        : source
          ? { tone: "ready", text: t(`${NS}.foot_ready_copy`, "{role} will be created with the {count, plural, one {# action} other {# actions}} of {source}.", { role: name.trim(), count: source.permissionKeys.length, source: source.name }) }
          : { tone: "ready", text: t(`${NS}.foot_ready_empty`, "{role} will be created as an empty role; grant its access next.", { role: name.trim() }) };

  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy={titleId} busy={busy}>
      <DialogFrame
        titleId={titleId}
        title={t(`${NS}.title`, "Create a role")}
        subtitle={t(`${NS}.subtitle`, "A role groups the pages, dashboard cards and actions its members can use.")}
        icon={ShieldPlus}
        hue={6}
        onClose={onClose}
        closeLabel={t(`${NS}.close`, "Close")}
        closeDisabled={busy}
        onSubmit={submit}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy}>{busy ? t(`${NS}.creating`, "Creating…") : t(`${NS}.create`, "Create role")}</DialogButton>
          </>
        )}
      >
        <DialogBody
          asideLabel={t(`${NS}.summary_label`, "Role summary")}
          aside={(
            <>
              <SummaryHeadline
                eyebrow={t(`${NS}.summary_eyebrow`, "New role")}
                value={name.trim() || t(`${NS}.summary_unnamed`, "Not named yet")}
                pill={<Pill tone={ready ? "ok" : "warn"}>{ready ? t(`${NS}.pill_ready`, "Ready") : t(`${NS}.pill_draft`, "Draft")}</Pill>}
              />
              <FactList items={[
                { id: "code", label: t(`${NS}.code`, "Role code"), value: effectiveCode || t(`${NS}.summary_none`, "Not set"), tone: effectiveCode ? undefined : "muted" },
                { id: "source", label: t(`${NS}.summary_source`, "Starts from"), value: source?.name ?? t(`${NS}.copy_none`, "No actions (empty role)") },
                { id: "actions", label: t(`${NS}.summary_actions`, "Actions"), value: count(source ? source.permissionKeys.length : 0) },
                { id: "pages", label: t(`${NS}.summary_pages`, "Pages"), value: count(source?.uiAccess ? source.uiAccess.pages.length : 0) },
                { id: "cards", label: t(`${NS}.summary_cards`, "Dashboard cards"), value: count(source?.uiAccess ? source.uiAccess.cards.length : 0) },
              ]} />
              <Eyebrow>{t(`${NS}.checks_heading`, "Checks")}</Eyebrow>
              <CheckList items={checks} label={t(`${NS}.checks_heading`, "Checks")} />
            </>
          )}
        >
          {errors.form ? <InlineError message={errors.form} /> : null}
          <DialogSection id={`${titleId}-s1`} step={1} done={ready} title={t(`${NS}.section_identity`, "Name and code")} description={t(`${NS}.section_identity_hint`, "The code is suggested from the name; edit it before you create the role.")}>
            <DialogGrid columns={2}>
              <FilledField id={`${titleId}-name`} ref={nameRef} required label={t(`${NS}.name`, "Role name")} value={name} maxLength={NAME_MAX}
                error={errors.name} onChange={(event) => { setName(event.target.value); setErrors({}); }} />
              <FilledField id={`${titleId}-code`} required label={t(`${NS}.code`, "Role code")} value={effectiveCode} maxLength={CODE_MAX}
                error={errors.code} hint={t(`${NS}.code_help`, "A stable identifier; it cannot be changed later.")}
                onChange={(event) => { setCodeTouched(true); setCode(event.target.value.toLowerCase()); setErrors({}); }} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id={`${titleId}-s2`} step={2} done={Boolean(source)} title={t(`${NS}.section_start`, "Starting actions")} description={t(`${NS}.section_start_hint`, "Copy the actions of an existing role, or start empty and grant access afterwards.")}>
            <FilledField as="select" id={`${titleId}-copy`} label={<>{t(`${NS}.copy`, "Start from the actions of")} <OptionalMark>{t(`${NS}.optional`, "(optional)")}</OptionalMark></>} value={copyFrom} onChange={(event) => setCopyFrom(event.target.value)}>
              <option value="">{t(`${NS}.copy_none`, "No actions (empty role)")}</option>
              {roles.filter((role) => !role.privileged).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
            </FilledField>
            {source ? (
              <FactList label={t(`${NS}.source_label`, "Role being copied")} items={[
                { id: "members", label: t(`${NS}.source_members`, "Members today"), value: count(source.memberCount) },
              ]} />
            ) : null}
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
