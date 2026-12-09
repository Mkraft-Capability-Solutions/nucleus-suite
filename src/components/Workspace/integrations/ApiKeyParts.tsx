"use client";

import { Copy, KeyRound, Search, X } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  Callout, CheckList, DialogButton, DialogSection, EmptyState, FactList, InlineError, SkeletonStack, SummaryHeadline,
  type CheckItem, type Fact,
} from "@/components/ui/dialog-kit";
import { formatDate, type PermissionEntry, type ResourceState, type Translate } from "../admin/adminApi";
import styles from "../admin/Admin.module.css";

/** Parts of the API key dialog: the scope picker, the live summary, and the one-time secret reveal. */

export const API_KEY_NS = "components.Workspace.IntegrationsView";
const NS = API_KEY_NS;
/** How many matching permissions the picker lists at once (the search narrows the rest). */
const SCOPE_LIST_LIMIT = 60;

export type KeyDraft = { name: string; environment: "sandbox" | "production"; scopes: string[]; expiresOn: string };

export function ScopePicker({ t, id, catalog, scopes, query, onQuery, onChange, error }: {
  t: Translate; id: string; catalog: ResourceState<{ permissions: PermissionEntry[] }>; scopes: string[]; query: string;
  onQuery: (value: string) => void; onChange: (next: string[]) => void; error?: string;
}) {
  const needle = query.trim().toLowerCase();
  const options = catalog.status === "ready"
    ? catalog.data.permissions.filter((entry) => !needle || entry.key.includes(needle)).filter((entry) => !scopes.includes(entry.key)).slice(0, SCOPE_LIST_LIMIT)
    : [];
  return (
    <div className={styles.field}>
      {scopes.length > 0 && (
        <div className={styles.chips} aria-label={t(`${NS}.text_selected_scopes`, "Selected scopes")}>
          {scopes.map((scope) => (
            <button key={scope} type="button" className={`${styles.chip} ${styles.chipActive}`} onClick={() => onChange(scopes.filter((item) => item !== scope))} aria-label={t(`${NS}.text_remove_scope`, "Remove {scope}", { scope })}>
              <span className={styles.mono}>{scope}</span><X size={12} aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      <FilledField compact id={`${id}-scope-search`} type="search" label={t(`${NS}.text_scope_search`, "Search permissions")} describedBy={`${id}-scopes-help`} value={query}
        onChange={(event) => onQuery(event.target.value)} endAdornment={<Search size={16} aria-hidden="true" />} />
      {catalog.status === "loading" && <SkeletonStack shapes={["line", "line"]} label={t(`${NS}.text_loading`, "Loading…")} />}
      {catalog.status === "error" && <InlineError message={catalog.message} />}
      {catalog.status === "ready" && options.length === 0 && (
        <EmptyState icon={Search} title={t(`${NS}.text_no_scope_match`, "No permission matches")} body={t(`${NS}.text_no_scope_match_body`, "Try another word, or clear the search.")} />
      )}
      {options.length > 0 && (
        <div className={styles.chips}>
          {options.map((entry) => (
            <button key={entry.key} type="button" className={styles.chip} onClick={() => onChange([...scopes, entry.key])}><span className={styles.mono}>{entry.key}</span></button>
          ))}
        </div>
      )}
      <span id={`${id}-scopes-help`} className={error ? styles.fieldError : styles.help} role={error ? "alert" : undefined}>{error ?? t(`${NS}.help_scopes`, "You can only issue scopes you hold yourself.")}</span>
    </div>
  );
}

function draftFacts(t: Translate, draft: KeyDraft, locale: string | undefined): Fact[] {
  const none = t(`${NS}.text_not_entered`, "Not entered");
  return [
    { id: "name", label: t(`${NS}.text_key_name`, "Key name"), value: draft.name.trim() || none, tone: draft.name.trim() ? undefined : "muted" },
    { id: "env", label: t(`${NS}.text_environment`, "Environment"), value: draft.environment === "production" ? t(`${NS}.env_production`, "Production") : t(`${NS}.env_sandbox`, "Sandbox"), tone: draft.environment === "production" ? "warn" : undefined },
    { id: "expiry", label: t(`${NS}.text_expiry`, "Expiry date"), value: formatDate(draft.expiresOn, locale) ?? none },
  ];
}

export function KeySummary({ t, draft, locale, checks, elevated }: { t: Translate; draft: KeyDraft; locale: string | undefined; checks: CheckItem[]; elevated: number }) {
  return (
    <>
      <SummaryHeadline eyebrow={t(`${NS}.text_scopes`, "Scopes")} value={new Intl.NumberFormat(locale || undefined).format(draft.scopes.length)}
        unit={t(`${NS}.text_scope_unit`, "{count, plural, one {scope} other {scopes}}", { count: draft.scopes.length })}
        caption={elevated > 0 ? t(`${NS}.text_elevated_caption`, "{count, plural, one {# carries} other {# carry}} elevated risk.", { count: elevated }) : undefined} />
      <FactList label={t(`${NS}.text_key_summary`, "Key summary")} items={draftFacts(t, draft, locale)} />
      <CheckList label={t(`${NS}.text_checks`, "Checks")} items={checks} />
      <Callout tone="info" icon={KeyRound}>{t(`${NS}.text_secret_hash_note`, "The key is shown once after it is generated; only a hash is stored.")}</Callout>
    </>
  );
}

export function SecretReveal({ t, secret, onCopy }: { t: Translate; secret: string; onCopy: () => void }) {
  return (
    <DialogSection id="api-key-secret" icon={KeyRound} tone="warn" title={t(`${NS}.text_secret_heading`, "Your new API key")}>
      <Callout tone="warn">{t(`${NS}.text_secret_once`, "Copy this key now. It is stored only as a hash and cannot be shown again.")}</Callout>
      <code className={styles.secret}>{secret}</code>
      <div>
        <DialogButton icon={Copy} onClick={onCopy}>{t(`${NS}.text_copy_key`, "Copy key")}</DialogButton>
      </div>
    </DialogSection>
  );
}

export function IssuedSummary({ t, draft, locale }: { t: Translate; draft: KeyDraft; locale: string | undefined }) {
  return (
    <>
      <SummaryHeadline eyebrow={t(`${NS}.text_scopes`, "Scopes")} value={new Intl.NumberFormat(locale || undefined).format(draft.scopes.length)}
        unit={t(`${NS}.text_scope_unit`, "{count, plural, one {scope} other {scopes}}", { count: draft.scopes.length })} />
      <FactList label={t(`${NS}.text_key_summary`, "Key summary")} items={draftFacts(t, draft, locale)} />
      <div className={styles.chips}>{draft.scopes.map((scope) => <span key={scope} className={`${styles.chip} ${styles.chipActive}`}><span className={styles.mono}>{scope}</span></span>)}</div>
    </>
  );
}
