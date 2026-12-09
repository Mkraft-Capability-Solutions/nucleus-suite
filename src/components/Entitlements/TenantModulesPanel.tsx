"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "@/context/I18nContext";
import type { EntitlementNode } from "@/lib/entitlements/tree";
import EntitlementsEditor from "./EntitlementsEditor";
import { patchEntitlements } from "./client";
import styles from "./Entitlements.module.css";

const PATH = "/api/v1/tenant/entitlements";

const NS = "components.Entitlements.Panel";

type Loaded = { tree: EntitlementNode[]; canManage: boolean; tenantName: string | null };

/**
 * Settings → Modules & features for the active organisation. Administrators (tenant.manage) switch
 * features and edit settings; modules and sub-modules are shown as the plan the platform set.
 */
export default function TenantModulesPanel() {
  const { t } = useTranslation();
  const [state, setState] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`${PATH}?detail=tree`, { cache: "no-store", credentials: "same-origin" })
      .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
      .then((body) => {
        if (!active) return;
        setState({ tree: body.data.tree, canManage: Boolean(body.data.canManage), tenantName: body.data.tenant?.name ?? null });
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  if (failed) return <div className={styles.alert} role="alert">{t(NS, "load_failed")}</div>;
  if (!state) return <p className={styles.status} role="status">{t(NS, "loading")}</p>;
  return (
    <EntitlementsEditor
      tree={state.tree}
      authority="tenant"
      readOnly={!state.canManage}
      intro={
        t(NS, state.canManage ? "intro_manage" : "intro_view", { name: state.tenantName ?? t(NS, "default_org") })
      }
      save={(changes) => patchEntitlements(PATH, changes)}
    />
  );
}
