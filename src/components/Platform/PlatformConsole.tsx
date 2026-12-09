"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import Link from "next/link";
import { Building2, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import EntitlementsEditor from "@/components/Entitlements/EntitlementsEditor";
import { patchEntitlements } from "@/components/Entitlements/client";
import { MODULE_CATALOG } from "@/lib/entitlements/catalog";
import type { EntitlementNode } from "@/lib/entitlements/tree";
import styles from "./Platform.module.css";
import OverflowTabs from "@/components/Common/OverflowTabs";
import PlatformRoles from "./PlatformRoles";
import PlatformSaasAdmins from "./PlatformSaasAdmins";
import { useTranslation } from "@/context/I18nContext";
import { platformCall, usePlatformT } from "./usePlatformT";
import { userErrorMessage } from "@/lib/errors/user-message";
import FilledField from "@/components/Common/FilledField";

const NS = "components.Platform.Console";
const MIN_REASON_LENGTH = 8;
const KNOWN_STATUSES = ["active", "suspended", "archived", "invited", "inactive", "disabled", "pending"];

type Tenant = {
  id: string;
  name: string;
  slug: string;
  status: "active" | "suspended" | "archived";
  member_count: number;
  owner_email: string | null;
};

type Member = { membership_id: string; name: string; email: string; status: string; role_codes: string[] };
type Role = { code: string; name: string };
type ApiError = { message: string; unreachable?: boolean; details?: Array<{ field: string; issue: string }> };

async function request<T>(url: string, init?: RequestInit): Promise<{ data?: T; error?: ApiError }> {
  try {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
    const body = await response.json().catch(() => null);
    if (!response.ok) return { error: { message: userErrorMessage({ status: response.status }), details: body?.error?.details ?? [] } };
    return { data: body?.data as T };
  } catch {
    return { error: { message: userErrorMessage(new TypeError("network")), unreachable: true } };
  }
}

function ErrorAlert({ error }: { error: ApiError | null }) {
  const { t } = useTranslation();
  if (!error) return null;
  return (
    <div className={styles.alert} role="alert">
      {error.message || t(NS, error.unreachable ? "unreachable" : "request_failed")}
      {error.details && error.details.length > 0 && (
        <ul>{error.details.map((detail) => <li key={`${detail.field}-${detail.issue}`}>{detail.issue}</li>)}</ul>
      )}
    </div>
  );
}

/** Platform operator console: organisations, their plan (modules → sub-modules → features) and users. */
export default function PlatformConsole({
  adminName,
  breakGlass = false,
  canManageRoles = false,
  initialTab = "modules",
  embedded = false,
}: {
  adminName: string | null;
  breakGlass?: boolean;
  canManageRoles?: boolean;
  initialTab?: "modules" | "users";
  /** True inside the application shell: the shell owns sign-out and navigation back to the workspace. */
  embedded?: boolean;
}) {
  const { k } = usePlatformT();
  const { t } = useTranslation();
  const statusLabel = (status: string) => (KNOWN_STATUSES.includes(status) ? t(NS, `status_${status}`) : status);
  const [tenants, setTenants] = useState<Tenant[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const [version, setVersion] = useState(0);
  const loadTenants = async () => setVersion((current) => current + 1);

  useEffect(() => {
    let active = true;
    void request<Tenant[]>("/api/v1/platform/tenants").then((result) => {
      if (!active) return;
      if (result.error) setError(result.error);
      else setTenants(result.data ?? []);
    });
    return () => {
      active = false;
    };
  }, [version]);

  const current = tenants?.find((tenant) => tenant.id === selected) ?? null;

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleRow}>
          <span className={styles.titleIcon} aria-hidden="true"><Building2 size={22} /></span>
          <div>
          <h1 className={styles.title}>{k("console_title")}</h1>
          <p className={styles.muted}>{k("console_lead", { name: adminName ?? k("break_glass_name") })}</p>
          </div>
        </div>
        {embedded ? null : breakGlass ? (
          <button
            type="button"
            className={styles.buttonSecondary}
            onClick={() => void platformCall("/api/v1/platform/break-glass/logout", { method: "POST", body: "{}" }).then(() => window.location.replace("/platform/login"))}
          >
            {k("sign_out")}
          </button>
        ) : (
          <Link className={styles.buttonSecondary} href="/workspace">{k("open_workspace")}</Link>
        )}
      </header>

      <ErrorAlert error={error} />

      {canManageRoles && <PlatformRoles />}
      {tenants && <PlatformSaasAdmins companies={tenants.filter((tenant) => tenant.status === "active").map((tenant) => ({ id: tenant.id, name: tenant.name }))} />}

      <div className={styles.layout}>
        <nav className={styles.sidebar} aria-label={t(NS, "orgs_title")}>
          <div className={styles.sidebarHeader}>
            <h2 className={styles.sectionTitle}>{t(NS, "orgs_title")}</h2>
            <button type="button" className={styles.buttonPrimary} onClick={() => { setCreating(true); setSelected(null); }}>
              <Plus size={16} aria-hidden="true" />{t(NS, "new_org")}
            </button>
          </div>
          {!tenants && <p className={styles.muted} role="status">{k("loading")}</p>}
          {tenants?.length === 0 && (
            <div className={styles.empty}>
              <span className={styles.emptyIcon} aria-hidden="true"><Building2 size={28} /></span>
              <p className={styles.muted}>{t(NS, "no_orgs")}</p>
              <button type="button" className={styles.buttonPrimary} onClick={() => { setCreating(true); setSelected(null); }}><Plus size={16} aria-hidden="true" />{t(NS, "new_org")}</button>
            </div>
          )}
          <ul className={styles.tenantList}>
            {tenants?.map((tenant) => (
              <li key={tenant.id}>
                <button
                  type="button"
                  className={styles.tenantButton}
                  aria-current={tenant.id === selected ? "true" : undefined}
                  onClick={() => { setSelected(tenant.id); setCreating(false); }}
                >
                  <span className={styles.tenantName}>{tenant.name}</span>
                  <span className={styles.muted}>
                    {tenant.slug} · {t(NS, "member_count", { count: tenant.member_count })}
                    {tenant.status !== "active" ? ` · ${statusLabel(tenant.status)}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <main className={styles.main}>
          {creating && (
            <CreateTenant
              onCreated={async (id) => {
                await loadTenants();
                setSelected(id);
              }}
            />
          )}
          {current && <TenantDetail key={current.id} tenant={current} onChanged={loadTenants} initialTab={initialTab} />}
          {!creating && !current && (
            <div className={`${styles.panel} ${styles.empty}`}>
              <span className={styles.emptyIcon} aria-hidden="true"><Building2 size={28} /></span>
              <p className={styles.muted}>{t(NS, "choose_org")}</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

function CreateTenant({ onCreated }: { onCreated: (id: string) => Promise<void> }) {
  const { t } = useTranslation();
  const optional = MODULE_CATALOG.filter((mod) => mod.tier !== "core");
  const [modules, setModules] = useState<Set<string>>(new Set(optional.filter((mod) => mod.tier === "standard").map((mod) => mod.key)));
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ id: string; name: string; ownerEmail: string; oneTimePassword: string | null } | null>(null);

  async function submit(form: HTMLFormElement) {
    const data = new FormData(form);
    setBusy(true);
    setError(null);
    const result = await request<{ id: string; name: string; ownerEmail: string; oneTimePassword: string | null }>("/api/v1/platform/tenants", {
      method: "POST",
      body: JSON.stringify({
        name: data.get("name"),
        slug: data.get("slug"),
        legalName: data.get("legalName") || undefined,
        ownerName: data.get("ownerName"),
        ownerEmail: data.get("ownerEmail"),
        modules: [...modules],
      }),
    });
    setBusy(false);
    if (result.error) return setError(result.error);
    setCreated(result.data!);
  }

  if (created) {
    return (
      <section className={styles.panel} aria-labelledby="created-title">
        <h2 id="created-title" className={styles.sectionTitle}>{t(NS, "created_title", { name: created.name })}</h2>
        {created.oneTimePassword ? (
          <p>
            {t(NS, "temp_password_prefix", { email: created.ownerEmail })} <code className={styles.code}>{created.oneTimePassword}</code>. {t(NS, "temp_password_note")}
          </p>
        ) : (
          <p>{t(NS, "existing_owner", { email: created.ownerEmail })}</p>
        )}
        <button type="button" className={styles.buttonPrimary} onClick={() => onCreated(created.id)}>{t(NS, "manage_org", { name: created.name })}</button>
      </section>
    );
  }

  return (
    <form className={styles.panel} aria-labelledby="create-title" onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
      <h2 id="create-title" className={styles.sectionTitle}>{t(NS, "new_org")}</h2>
      <ErrorAlert error={error} />
      <div className={styles.grid}>
        <FilledField label={t(NS, "f_name")} name="name" required minLength={2} maxLength={160} />
        <FilledField label={t(NS, "f_slug")} name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" minLength={3} maxLength={80} hint={t(NS, "slug_placeholder")} />
        <FilledField label={t(NS, "f_legal")} name="legalName" maxLength={220} />
        <FilledField label={t(NS, "f_owner_name")} name="ownerName" required minLength={2} maxLength={120} />
        <FilledField label={t(NS, "f_owner_email")} name="ownerEmail" type="email" required />
      </div>
      <fieldset className={styles.fieldset}>
        <legend className={styles.legend}>{t(NS, "modules_legend")}</legend>
        <div className={styles.checkboxes}>
          {optional.map((mod) => (
            <label key={mod.key} className={styles.checkbox}>
              <input
                type="checkbox"
                checked={modules.has(mod.key)}
                onChange={(event) => {
                  const next = new Set(modules);
                  if (event.target.checked) next.add(mod.key);
                  else next.delete(mod.key);
                  setModules(next);
                }}
              />
              {mod.name}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <button type="submit" className={styles.buttonPrimary} disabled={busy}>{busy ? t(NS, "creating") : t(NS, "create_org")}</button>
      </div>
    </form>
  );
}

function TenantDetail({ tenant, onChanged, initialTab }: { tenant: Tenant; onChanged: () => Promise<void>; initialTab: "modules" | "users" }) {
  const { t } = useTranslation();
  const statusLabel = (status: string) => (KNOWN_STATUSES.includes(status) ? t(NS, `status_${status}`) : status);
  const [tab, setTab] = useState<"modules" | "users">(initialTab);
  const [tree, setTree] = useState<EntitlementNode[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/api/v1/platform/tenants/${tenant.id}`;

  useEffect(() => {
    void request<{ tree: EntitlementNode[] }>(`${base}/entitlements`).then((result) => {
      if (result.error) setError(result.error);
      else setTree(result.data!.tree);
    });
  }, [base]);

  async function changeStatus(status: "active" | "suspended") {
    setBusy(true);
    setError(null);
    const result = await request(base, { method: "PATCH", body: JSON.stringify({ status, reason }) });
    setBusy(false);
    if (result.error) return setError(result.error);
    setReason("");
    await onChanged();
  }

  return (
    <section className={styles.panel} aria-labelledby="tenant-title">
      <div className={styles.tenantHeader}>
        <div>
          <h2 id="tenant-title" className={styles.sectionTitle}>{tenant.name}</h2>
          <p className={styles.muted}>{tenant.slug} · {statusLabel(tenant.status)}{tenant.owner_email ? ` · ${t(NS, "tenant_owner", { email: tenant.owner_email })}` : ""}</p>
        </div>
        <div className={styles.statusForm}>
          <FilledField label={t(NS, "status_reason")} value={reason} onChange={(event) => setReason(event.target.value)} minLength={MIN_REASON_LENGTH} maxLength={500} hint={t(NS, "reason_placeholder", { count: MIN_REASON_LENGTH })} />
          {tenant.status === "active" ? (
            <button type="button" className={styles.buttonDanger} disabled={busy || reason.trim().length < MIN_REASON_LENGTH} onClick={() => changeStatus("suspended")}>{t(NS, "suspend")}</button>
          ) : (
            <button type="button" className={styles.buttonSecondary} disabled={busy || reason.trim().length < MIN_REASON_LENGTH} onClick={() => changeStatus("active")}>{t(NS, "reactivate")}</button>
          )}
        </div>
      </div>
      <ErrorAlert error={error} />

      <OverflowTabs className={styles.tabs} aria-label={t(NS, "tenant_settings_aria", { name: tenant.name })}>
        <button type="button" role="tab" aria-selected={tab === "modules"} className={styles.tab} onClick={() => setTab("modules")}>{t(NS, "tab_modules")}</button>
        <button type="button" role="tab" aria-selected={tab === "users"} className={styles.tab} onClick={() => setTab("users")}>{t(NS, "tab_users")}</button>
      </OverflowTabs>

      {tab === "modules" && (tree ? (
        <EntitlementsEditor
          tree={tree}
          authority="platform"
          intro={t(NS, "entitlements_intro")}
          save={(changes) => patchEntitlements(`${base}/entitlements`, changes)}
        />
      ) : !error && <p className={styles.muted} role="status">{t(NS, "loading_modules")}</p>)}

      {tab === "users" && <TenantUsers base={base} active={tenant.status === "active"} onChanged={onChanged} />}
    </section>
  );
}

function TenantUsers({ base, active, onChanged }: { base: string; active: boolean; onChanged: () => Promise<void> }) {
  const { t } = useTranslation();
  const { k } = usePlatformT();
  const statusLabel = (status: string) => (KNOWN_STATUSES.includes(status) ? t(NS, `status_${status}`) : status);
  const [data, setData] = useState<{ roles: Role[]; members: Member[] } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [roles, setRoles] = useState<Set<string>>(new Set(["employee"]));
  const [created, setCreated] = useState<{ email: string; oneTimePassword: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const [version, setVersion] = useState(0);
  const load = async () => setVersion((current) => current + 1);

  useEffect(() => {
    let active = true;
    void request<{ roles: Role[]; members: Member[] }>(`${base}/users`).then((result) => {
      if (!active) return;
      if (result.error) setError(result.error);
      else setData(result.data!);
    });
    return () => {
      active = false;
    };
  }, [base, version]);

  async function submit(form: HTMLFormElement) {
    const values = new FormData(form);
    setBusy(true);
    setError(null);
    const result = await request<{ email: string; oneTimePassword: string | null }>(`${base}/users`, {
      method: "POST",
      body: JSON.stringify({ name: values.get("name"), email: values.get("email"), roleCodes: [...roles] }),
    });
    setBusy(false);
    if (result.error) return setError(result.error);
    setCreated(result.data!);
    form.reset();
    await load();
    await onChanged();
  }

  async function resetPassword(member: Member) {
    setBusy(true);
    setError(null);
    const result = await request<{ email: string; oneTimePassword: string }>(`${base}/users/${member.membership_id}/password`, { method: "POST", body: "{}" });
    setBusy(false);
    if (result.error) return setError(result.error);
    setCreated(result.data!);
  }

  if (!data) return error ? <ErrorAlert error={error} /> : <p className={styles.muted} role="status">{t(NS, "loading_users")}</p>;
  return (
    <div className={styles.stack}>
      <PagedRows rows={data.members}>{(pageRows, pager) => (<><div className={styles.tableWrap}><table className={styles.table}>
        <caption className={styles.caption}>{t(NS, "members")}</caption>
        <thead>
          <tr><th scope="col">{k("col_name")}</th><th scope="col">{k("col_email")}</th><th scope="col">{t(NS, "col_roles")}</th><th scope="col">{t(NS, "col_status")}</th><th scope="col"><span className={styles.srOnly}>{k("col_actions")}</span></th></tr>
        </thead>
        <tbody>
          {pageRows.map((member) => (
            <tr key={member.membership_id}>
              <td data-label={k("col_name")}>{member.name}</td>
              <td data-label={k("col_email")}>{member.email}</td>
              <td data-label={t(NS, "col_roles")}>{member.role_codes.join(", ") || t("common.not_available", "Not available")}</td>
              <td data-label={t(NS, "col_status")}>{statusLabel(member.status)}</td>
              <td data-label="">
                <button type="button" className={styles.buttonSecondary} disabled={busy} onClick={() => void resetPassword(member)}>
                  {t(NS, "reset_password")}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>{pager}</>)}</PagedRows>

      <form className={styles.stack} aria-labelledby="add-user-title" onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
        <h3 id="add-user-title" className={styles.subTitle}>{t(NS, "add_user_title")}</h3>
        <ErrorAlert error={error} />
        {created && (
          <p className={styles.notice} role="status">
            {created.oneTimePassword ? <>{t(NS, "temp_password_prefix", { email: created.email })} <code className={styles.code}>{created.oneTimePassword}</code> {t(NS, "shown_once")}</> : <>{t(NS, "existing_added", { email: created.email })}</>}
          </p>
        )}
        {!active && <p className={styles.muted}>{t(NS, "reactivate_first")}</p>}
        <div className={styles.grid}>
          <FilledField label={k("col_name")} name="name" required minLength={2} maxLength={120} />
          <FilledField label={k("col_email")} name="email" type="email" required />
        </div>
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>{t(NS, "col_roles")}</legend>
          <div className={styles.checkboxes}>
            {data.roles.map((role) => (
              <label key={role.code} className={styles.checkbox}>
                <input
                  type="checkbox"
                  checked={roles.has(role.code)}
                  onChange={(event) => {
                    const next = new Set(roles);
                    if (event.target.checked) next.add(role.code);
                    else next.delete(role.code);
                    setRoles(next);
                  }}
                />
                {role.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <button type="submit" className={styles.buttonPrimary} disabled={busy || !active || roles.size === 0}>{busy ? t(NS, "adding") : t(NS, "add_user")}</button>
        </div>
      </form>
    </div>
  );
}
