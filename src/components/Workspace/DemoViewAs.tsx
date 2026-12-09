"use client";

import { useState } from "react";
import { FilledField } from "@/components/Common/FilledField";
import { useT } from "@/hooks/useT";
import { useApiRead } from "@/lib/http/use-api-read";
import { clearFetchCache } from "@/lib/http/coalesce-fetch";
import styles from "./DemoViewAs.module.css";

type PersonaOption = { membershipId: string; name: string; email: string; roles: string[]; self: boolean };
type ViewAsState = { enabled: boolean; current: string; options: PersonaOption[] };

const NS = "components.AppWorkspace";

/**
 * Footer "Design preview · view as" switcher (migrations 0078, 0082). Renders for a company's demo login and for the
 * platform super admin in a company they belong to: the server returns `enabled: false` for everyone else, so nothing
 * shows. Switching reloads the workspace under the chosen member's roles; the database checks every switch.
 */
export function DemoViewAs({ placement = "footer" }: { placement?: "footer" | "drawer" }) {
  const { t } = useT();
  const { state } = useApiRead<ViewAsState>("/api/v1/identity/view-as");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  if (state.status !== "ready" || !state.data.enabled) return null;
  const { current, options } = state.data;

  async function choose(membershipId: string) {
    if (membershipId === current) return;
    setPending(true);
    setFailed(false);
    const response = await fetch("/api/v1/identity/view-as", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ membershipId }),
    }).catch(() => null);
    if (!response?.ok) {
      setPending(false);
      setFailed(true);
      return;
    }
    // Every cached response belongs to the previous member's view.
    clearFetchCache();
    window.location.reload();
  }

  return (
    <span className={placement === "drawer" ? `${styles.viewAs} ${styles.drawerPanel}` : styles.viewAs}>
      <FilledField
        as="select"
        compact
        label={t(`${NS}.view_as_preview_label`, "Design preview · view as")}
        className={styles.field}
        value={current}
        disabled={pending}
        aria-busy={pending}
        onChange={(event) => void choose(event.target.value)}
      >
        {options.map((option) => (
          <option key={option.membershipId} value={option.membershipId}>
            {option.self
              ? t(`${NS}.view_as_self_you`, "{name} (you)", { name: option.name })
              : t(`${NS}.view_as_option`, "{name} · {roles}", { name: option.name, roles: option.roles.join(", ") || t(`${NS}.view_as_no_role`, "No role") })}
          </option>
        ))}
      </FilledField>
      {failed ? <span role="alert" className={styles.error}>{t(`${NS}.view_as_failed`, "Could not switch the view. Try again.")}</span> : null}
    </span>
  );
}
