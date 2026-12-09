"use client";

import { useId, useState } from "react";
import { FlaskConical, KeyRound, Rocket } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { useTranslation } from "@/context/I18nContext";
import {
  DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, Segmented,
  type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { daysAhead, formatDate, send, useResource, useSubmitKey, type AccessCatalog, type Translate } from "../admin/adminApi";
import { useToast } from "../admin/AdminParts";
import { API_KEY_NS as NS, IssuedSummary, KeySummary, ScopePicker, SecretReveal, type KeyDraft } from "./ApiKeyParts";
import type { ApiKeyView } from "./types";

/**
 * Issue an API key (POST /api/v1/integrations/api-keys) in the form archetype: name and environment, scopes, expiry,
 * with a live summary and checks beside them. Validation mirrors createApiKeySchema. The secret is shown once, in the
 * same dialog, with a copy action; it is stored only as a hash.
 */

const NAME_MIN = 3;
const NAME_MAX = 80;
/** Expiry window the schema allows: tomorrow up to a year and a day ahead. */
const EXPIRY_MAX_DAYS = 366;
const EXPIRY_DEFAULT_DAYS = 90;
const LOW_RISK = "standard";
type Field = "name" | "scopes" | "expiresOn" | "form";

export default function ApiKeyDialog({ t, onClose, onIssued }: { t: Translate; onClose: () => void; onIssued: () => void }) {
  const id = useId();
  const titleId = `${id}-title`;
  const toast = useToast();
  const submitKey = useSubmitKey();
  const catalog = useResource<AccessCatalog>("/api/v1/access/catalog", t(`${NS}.text_scopes_failed`, "Scopes could not be loaded."));
  const [draft, setDraft] = useState<KeyDraft>(() => ({ name: "", environment: "sandbox", scopes: [], expiresOn: daysAhead(EXPIRY_DEFAULT_DAYS) }));
  const [scopeQuery, setScopeQuery] = useState("");
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const { locale } = useTranslation();

  const update = (patch: Partial<KeyDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const next = { ...current };
      delete next.form;
      for (const key of Object.keys(patch)) delete next[key];
      return next;
    });
  };

  const name = draft.name.trim();
  const live: Partial<Record<Field, string>> = {};
  if (name.length < NAME_MIN || name.length > NAME_MAX) live.name = t(`${NS}.err_key_name`, "Use 3 to 80 characters.");
  if (draft.scopes.length === 0) live.scopes = t(`${NS}.err_scopes`, "Choose at least one scope.");
  if (draft.expiresOn <= daysAhead(0) || draft.expiresOn > daysAhead(EXPIRY_MAX_DAYS)) live.expiresOn = t(`${NS}.err_expiry`, "Choose a future date within one year.");

  const submit = async () => {
    setErrors(live);
    const first = (["name", "scopes", "expiresOn"] as const).find((field) => live[field]);
    if (first) {
      document.getElementById(first === "name" ? `${id}-name` : first === "scopes" ? `${id}-scope-search` : `${id}-exp`)?.focus();
      return;
    }
    if (busy) return;
    const body = { name, environment: draft.environment, scopes: [...draft.scopes].sort(), expiresOn: draft.expiresOn };
    setBusy(true);
    const result = await send<{ key: ApiKeyView; secret: string }>("/api/v1/integrations/api-keys", {
      method: "POST", body, idempotencyKey: submitKey.key(JSON.stringify(body)), fallback: t(`${NS}.text_issue_failed`, "The key could not be issued."),
    });
    setBusy(false);
    if (!result.ok || !result.data) {
      const message = result.error?.message ?? t(`${NS}.text_issue_failed`, "The key could not be issued.");
      const field = result.error?.details[0]?.field;
      setErrors(field && ["name", "scopes", "expiresOn"].includes(field) ? { [field]: message } : { form: message });
      return;
    }
    submitKey.done();
    setSecret(result.data.secret);
    onIssued();
  };

  const copy = async () => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret);
      toast(t(`${NS}.toast_copied_title`, "Copied"), t(`${NS}.toast_copied`, "The key is on your clipboard. Store it in a secret manager."), "success");
    } catch {
      toast(t(`${NS}.toast_copy_failed_title`, "Copy failed"), t(`${NS}.toast_copy_failed`, "Select the key and copy it manually."), "error");
    }
  };

  const permissions = catalog.state.status === "ready" ? catalog.state.data.permissions : [];
  const elevated = draft.scopes.filter((scope) => (permissions.find((entry) => entry.key === scope)?.risk ?? LOW_RISK) !== LOW_RISK).length;
  const checks: CheckItem[] = [
    { id: "name", severity: live.name ? "info" : "ok", text: live.name ? t(`${NS}.text_check_name_todo`, "Name the key (3 to 80 characters).") : t(`${NS}.text_check_name_ok`, "The key is named.") },
    { id: "scopes", severity: live.scopes ? "info" : "ok", text: live.scopes ? t(`${NS}.err_scopes`, "Choose at least one scope.") : t(`${NS}.text_check_scopes_ok`, "{count, plural, one {# scope} other {# scopes}} chosen.", { count: draft.scopes.length }) },
    { id: "expiry", severity: live.expiresOn ? "block" : "ok", text: live.expiresOn ?? t(`${NS}.text_check_expiry_ok`, "Expires on {date}.", { date: formatDate(draft.expiresOn, locale) ?? draft.expiresOn }) },
    ...(draft.environment === "production" ? [{ id: "prod", severity: "warn" as const, text: t(`${NS}.text_check_production`, "Production keys act on live tenant data.") }] : []),
    ...(elevated > 0 ? [{ id: "risk", severity: "warn" as const, text: t(`${NS}.text_check_elevated`, "{count, plural, one {# chosen scope carries} other {# chosen scopes carry}} elevated risk.", { count: elevated }) }] : []),
  ];

  const status: FootStatusValue = secret
    ? { tone: "warn", text: t(`${NS}.text_foot_secret`, "Copy the key before you close this window; it cannot be shown again.") }
    : errors.form ? { tone: "failed", text: errors.form }
      : Object.keys(live).length > 0 ? { tone: "idle", text: t(`${NS}.text_foot_todo`, "Name the key, choose its scopes and an expiry date to generate it.") }
        : { tone: "ready", text: t(`${NS}.text_foot_ready`, "Generates a {environment, select, production {production} other {sandbox}} key with {count, plural, one {# scope} other {# scopes}}, valid until {date}.", { environment: draft.environment, count: draft.scopes.length, date: formatDate(draft.expiresOn, locale) ?? draft.expiresOn }) };

  const frame = {
    titleId, icon: KeyRound, hue: 6 as const, onClose, closeDisabled: busy, closeLabel: t(`${NS}.text_close`, "Close"), status,
    title: t(`${NS}.text_issue_title`, "Generate API key"),
    subtitle: t(`${NS}.text_issue_subtitle`, "For server-to-server calls into this workspace, limited to the scopes you choose."),
  };

  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy={titleId} busy={busy}>
      {secret ? (
        <DialogFrame as="div" {...frame} actions={<DialogButton variant="primary" intent="success" onClick={onClose}>{t(`${NS}.text_done`, "Done")}</DialogButton>}>
          <DialogBody asideLabel={t(`${NS}.text_key_summary`, "Key summary")} aside={<IssuedSummary t={t} draft={draft} locale={locale} />}>
            <SecretReveal t={t} secret={secret} onCopy={() => void copy()} />
          </DialogBody>
        </DialogFrame>
      ) : (
        <DialogFrame {...frame} onSubmit={(event) => { event.preventDefault(); void submit(); }}
          actions={(
            <>
              <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
              <DialogButton type="submit" variant="primary" intent="success" icon={KeyRound} busy={busy}>{busy ? t(`${NS}.text_issuing`, "Issuing…") : t(`${NS}.text_issue`, "Generate key")}</DialogButton>
            </>
          )}>
          <DialogBody asideLabel={t(`${NS}.text_key_summary`, "Key summary")} aside={<KeySummary t={t} draft={draft} locale={locale} checks={checks} elevated={elevated} />}>
            {errors.form && <InlineError message={errors.form} />}
            <DialogSection id={`${id}-identity`} step={1} done={!live.name} title={t(`${NS}.text_section_identity`, "Name and environment")}>
              <DialogGrid columns={2}>
                <FilledField id={`${id}-name`} required label={t(`${NS}.text_key_name`, "Key name")} value={draft.name} maxLength={NAME_MAX} error={errors.name} onChange={(event) => update({ name: event.target.value })} />
                <Segmented name={`${id}-env`} legend={t(`${NS}.text_environment`, "Environment")} value={draft.environment} onChange={(environment) => update({ environment })}
                  tone={draft.environment === "production" ? "warn" : undefined}
                  options={[
                    { value: "sandbox", icon: FlaskConical, label: t(`${NS}.env_sandbox`, "Sandbox") },
                    { value: "production", icon: Rocket, label: t(`${NS}.env_production`, "Production") },
                  ]} />
              </DialogGrid>
            </DialogSection>
            <DialogSection id={`${id}-scopes`} step={2} done={!live.scopes} grow title={t(`${NS}.text_scopes`, "Scopes")}>
              <ScopePicker t={t} id={id} catalog={catalog.state} scopes={draft.scopes} query={scopeQuery} onQuery={setScopeQuery} onChange={(scopes) => update({ scopes })} error={errors.scopes} />
            </DialogSection>
            <DialogSection id={`${id}-expiry`} step={3} done={!live.expiresOn} title={t(`${NS}.text_expiry`, "Expiry date")}>
              <DialogGrid columns={2}>
                <FilledField id={`${id}-exp`} type="date" required label={t(`${NS}.text_expiry`, "Expiry date")} min={daysAhead(1)} max={daysAhead(EXPIRY_MAX_DAYS)} value={draft.expiresOn} error={errors.expiresOn}
                  hint={t(`${NS}.text_expiry_hint`, "Up to one year ahead.")} onChange={(event) => update({ expiresOn: event.target.value })} />
              </DialogGrid>
            </DialogSection>
          </DialogBody>
        </DialogFrame>
      )}
    </KitDialog>
  );
}
