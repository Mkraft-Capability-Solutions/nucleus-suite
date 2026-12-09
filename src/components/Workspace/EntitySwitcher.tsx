"use client";

import React, { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import ChevronDown from "@mui/icons-material/ExpandMore";
import Business from "@mui/icons-material/ApartmentOutlined";
import Check from "@mui/icons-material/Check";
import Refresh from "@mui/icons-material/Refresh";
import { useTranslation } from "@/context/I18nContext";
import { useAuth } from "@/context/AuthContext";
import styles from "./EntitySwitcher.module.css";
import own from './EntitySwitcher.module.css';
import { FilledField } from "@/components/Common/FilledField";
import { userErrorMessage } from "@/lib/errors/user-message";
import iconSize from "@/styles/icon-size.module.css";

/** Mirrors src/server/organization/active-entity.ts (HierarchyNode, ActiveEntity). */
export type HierarchyNode = {
  id: string; parentId: string | null; rootGroupId: string; legalName: string; code: string | null;
  industryVertical: string | null; defaultCurrency: string; status: string; selectable: boolean; children: HierarchyNode[];
};
export type CompanyScope = { companyIds: string[] | "ALL" };
type Selection = { companyId: string } | "ALL_GROUP_ENTITIES" | null;
type ActiveEntity = { selection: Selection; scope: CompanyScope; canSelectAll: boolean };

export const ACTIVE_ENTITY_EVENT = "nucleus:active-entity-changed";
const ALL = "ALL_GROUP_ENTITIES";

type Row = { node: HierarchyNode; depth: number };

function flatten(nodes: HierarchyNode[], depth = 0, out: Row[] = []): Row[] {
  for (const node of nodes) {
    out.push({ node, depth });
    flatten(node.children, depth + 1, out);
  }
  return out;
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(userErrorMessage({ status: response.status })), { status: response.status });
  return body.data as T;
}

/** Header pill that scopes the workspace to one company of the group, or all of them for group administrators. */
type TenantAccess = { tenant?: { id?: string; name?: string } | null; memberships?: Array<{ id: string; name: string }> } | null;
type AuthShape = { tenantAccess?: TenantAccess; switchTenant: (tenantId: string) => Promise<boolean> };

export default function EntitySwitcher() {
  const { t } = useTranslation();
  // Organisations (tenants) the user belongs to: each is a separate company with its own data. Listed first so a
  // member of several can switch from the header instead of the profile menu.
  const { tenantAccess, switchTenant } = useAuth() as unknown as AuthShape;
  const organisations = tenantAccess?.memberships ?? [];
  const activeTenantId = tenantAccess?.tenant?.id ?? null;
  const [switching, setSwitching] = useState<string | null>(null);
  const [tree, setTree] = useState<HierarchyNode[] | null>(null);
  const [active, setActive] = useState<ActiveEntity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [hierarchy, current] = await Promise.all([
        fetch("/api/v1/organizations/hierarchy", { credentials: "same-origin" }),
        fetch("/api/v1/session/active-entity", { credentials: "same-origin" }),
      ]);
      // Feature off or no access: the switcher is simply not offered.
      if (hierarchy.status === 401 || hierarchy.status === 403) { setHidden(true); return; }
      const data = await readJson<{ tree: HierarchyNode[]; canSelectAll: boolean }>(hierarchy);
      setTree(data.tree);
      setActive(await readJson<ActiveEntity>(current));
    } catch {
      setError(t("components.Workspace.EntitySwitcher.load_error", "Companies could not be loaded."));
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => { if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const rows = useMemo(() => flatten(tree ?? []), [tree]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(({ node }) => node.legalName.toLowerCase().includes(q) || (node.code ?? "").toLowerCase().includes(q));
  }, [rows, query]);

  const selectedId = active?.selection && active.selection !== ALL ? active.selection.companyId : null;
  const allLabel = tenantAccess?.tenant?.name ?? t("components.Workspace.EntitySwitcher.all", "All group companies");
  const selectableCount = rows.filter((row) => row.node.selectable).length;
  const currentLabel = selectedId
    ? rows.find((row) => row.node.id === selectedId)?.node.legalName ?? allLabel
    : active?.canSelectAll || selectableCount !== 1 ? allLabel : rows.find((row) => row.node.selectable)?.node.legalName ?? allLabel;

  async function choose(companyId: string) {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/v1/session/active-entity", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ companyId }),
      });
      const next = await readJson<ActiveEntity>(response);
      setActive(next);
      setOpen(false);
      setQuery("");
      window.dispatchEvent(new CustomEvent(ACTIVE_ENTITY_EVENT, { detail: { selection: next.selection, scope: next.scope } }));
      // Every open screen was loaded for the previous company: reload so each one reads the new selection.
      window.location.reload();
    } catch {
      setError(t("components.Workspace.EntitySwitcher.save_error", "The company could not be selected."));
    } finally {
      setSaving(false);
    }
  }

  async function chooseOrganisation(tenantId: string) {
    if (tenantId === activeTenantId) { setOpen(false); return; }
    setSwitching(tenantId);
    // switchTenant reloads the workspace on success; on failure the menu stays open with the message.
    if (!(await switchTenant(tenantId))) {
      setSwitching(null);
      setError(t("components.Workspace.EntitySwitcher.switch_error", "The organisation could not be opened."));
    }
  }

  if ((hidden || (tree && tree.length === 0)) && organisations.length < 2) return null;

  return (
    <div ref={ref} className={styles.wrap}>
      <button type="button" className={styles.pill} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        aria-label={t("components.Workspace.EntitySwitcher.aria", "Active company: {name}", { name: currentLabel })}>
        <Business className={iconSize.s16} aria-hidden="true" />
        <span className={styles.label}>{tree ? currentLabel : t("components.Workspace.EntitySwitcher.loading", "Loading companies…")}</span>
        <ChevronDown className={iconSize.s14} aria-hidden="true" />
      </button>
      {open && (
        <div className={styles.menu}>
          <FilledField compact className={styles.search} id="entity-switcher-search" type="search" autoFocus value={query} onChange={(event) => setQuery(event.target.value)}
            label={t("components.Workspace.EntitySwitcher.search", "Search companies")} />
          {error && <div className={`${styles.state} ${styles.error}`} role="alert">{error} <button type="button" className={styles.item} onClick={() => void load()}>{t("components.Workspace.EntitySwitcher.retry", "Try again")}</button></div>}
          {!tree && !error && <div className={styles.state}>{t("components.Workspace.EntitySwitcher.loading", "Loading companies…")}</div>}
          {organisations.length > 1 && !query && (
            <>
              <div className={styles.section}>{t("components.Workspace.EntitySwitcher.organisations", "Organisations")}</div>
              <ul className={styles.list} role="listbox" aria-busy={switching !== null} aria-label={t("components.Workspace.EntitySwitcher.organisations", "Organisations")}>
                {organisations.map((org) => (
                  <li key={org.id} role="option" aria-selected={org.id === activeTenantId}>
                    <button type="button" disabled={switching !== null} className={`${styles.item} ${org.id === activeTenantId ? styles.itemActive : ""}`} onClick={() => void chooseOrganisation(org.id)}>
                      {org.name}
                      {org.id === activeTenantId && <Check className={iconSize.s14} aria-hidden="true" />}
                    </button>
                  </li>
                ))}
              </ul>
              {tree && tree.length > 0 && <div className={styles.section}>{t("components.Workspace.EntitySwitcher.legal_entities", "Legal entities in this organisation")}</div>}
            </>
          )}
          {tree && tree.length > 0 && (
            <ul className={styles.list} role="listbox" aria-busy={saving}>
              {active?.canSelectAll && !query && (
                <li role="option" aria-selected={active.selection === ALL || !active.selection}>
                  <button type="button" disabled={saving} className={`${styles.item} ${active.selection === ALL || !active.selection ? styles.itemActive : ""} ${own.dynPaddingInlineStart}`} onClick={() => void choose(ALL)}>
                    {allLabel}
                    {(active.selection === ALL || !active.selection) && <Check className={iconSize.s14} aria-hidden="true" />}
                  </button>
                </li>
              )}
              {filtered.length === 0 && <li className={styles.state}>{t("components.Workspace.EntitySwitcher.empty", "No company matches your search.")}</li>}
              {filtered.map(({ node, depth }) => (
                <li key={node.id} role="option" aria-selected={node.id === selectedId} aria-disabled={!node.selectable}>
                  <button type="button" disabled={!node.selectable || saving} className={`${styles.item} ${node.id === selectedId ? styles.itemActive : ""}`}
                    style={{ "--depth": query ? 0 : depth } as CSSProperties} onClick={() => void choose(node.id)}>
                    {node.legalName}
                    {node.id === selectedId && <Check className={iconSize.s14} aria-hidden="true" />}
                    <span className={styles.meta}>{node.code ?? node.defaultCurrency}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {/* Header stays one tidy row: a failed load is a small retry icon with the message as its label and tooltip. */}
      {error && !open && (
        <button type="button" className={styles.retryIcon} onClick={() => void load()} aria-label={`${error} ${t("components.Workspace.EntitySwitcher.retry", "Try again")}`} title={error}>
          <Refresh fontSize="small" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
