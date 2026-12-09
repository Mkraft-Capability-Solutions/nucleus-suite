"use client";

import { useEffect, useState } from "react";
import { StateLine, errorText, fieldId } from "./Field";
import type { FieldError } from "./options";
import type { DemoT } from "./i18n";
import styles from "./DemoData.module.css";
import FilledField from "@/components/Common/FilledField";

type Entity = { id: string; name: string };
type Loaded = { tenantId: string; ok: boolean; items: Entity[] };

/** Legal-entity dropdown for the chosen organisation (names only; the selected value is the entity reference the API expects). */
export default function LegalEntitySelect({ name, label, hint, tenantId, value, onChange, required, emptyOption, error, k }: {
  name: string;
  label: string;
  hint?: string;
  tenantId: string | null;
  value: string;
  onChange: (id: string) => void;
  required?: boolean;
  /** Label of the empty choice (e.g. "primary legal entity"); omit to force a selection. */
  emptyOption?: string;
  error?: FieldError;
  k: DemoT;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!tenantId) return;
    let active = true;
    void fetch(`/api/v1/platform/tenants/${tenantId}/legal-entities`, { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as { data?: Entity[] } | null;
        if (active) setLoaded({ tenantId, ok: response.ok && Array.isArray(body?.data), items: body?.data ?? [] });
      })
      .catch(() => { if (active) setLoaded({ tenantId, ok: false, items: [] }); });
    return () => { active = false; };
  }, [tenantId]);

  // Derived: a result for another organisation counts as still loading.
  const current = tenantId && loaded?.tenantId === tenantId ? loaded : null;
  const state = { status: !tenantId ? "idle" : !current ? "loading" : current.ok ? "ready" : "error", items: current?.ok ? current.items : [] } as const;
  const disabled = !tenantId || state.status !== "ready";
  return (
    <div className={styles.f}>
      <FilledField as="select" id={fieldId(name)} name={name} label={required ? label : <>{label}<span className={styles.opt}>{k("label_optional")}</span></>}
        required={required} hint={hint} error={errorText(k, error)} disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{emptyOption ?? k("label_choose")}</option>
        {state.items.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
      </FilledField>
      {state.status === "loading" && <StateLine tone="loading">{k("state_loading_entities")}</StateLine>}
      {state.status === "error" && <span className={styles.err} role="alert">{k("err_entities")}</span>}
      {state.status === "ready" && state.items.length === 0 && <StateLine tone="empty">{k("empty_entities")}</StateLine>}
    </div>
  );
}
