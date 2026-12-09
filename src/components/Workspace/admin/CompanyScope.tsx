"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { Building2 } from "lucide-react";
import { useResource } from "./adminApi";
import { StateBox, useT } from "./AdminParts";
import styles from "./Admin.module.css";
import { FilledField } from "@/components/Common/FilledField";

/**
 * Company scope of the Access Control Studio, shown to platform operators only (server allowlist).
 * Company admins never see this picker: their studio is always their own tenant, and the API returns 403
 * if another tenantId is passed. Membership decides who belongs to a company; the email domain is display only.
 */

export const OWN_COMPANY = "";
export const ALL_COMPANIES = "__all__";

type PlatformTenant = { id: string; name: string; status: string; member_count: number };
type MemberRow = { id: string; name: string; email: string | null; status: string; roleNames: string[] };
type RoleRow = { id: string; name: string; memberCount: number; systemManaged: boolean };

const NS = "navigation";

export function useCompanies(enabled: boolean) {
  const t = useT();
  return useResource<PlatformTenant[]>(enabled ? "/api/v1/platform/tenants" : null, t(`${NS}.studioCompaniesFailed`, "Companies could not be loaded."));
}

export function CompanyPicker({ value, onChange, companies, ownTenantId }: { value: string; onChange: (next: string) => void; companies: PlatformTenant[]; ownTenantId: string | null }) {
  const t = useT();
  return (
    <FilledField as="select" id="admin-company-scope" compact className={styles.companyScope} label={t(`${NS}.studioCompany`, "Company")} value={value} onChange={(event) => onChange(event.target.value)}>
        <option value={OWN_COMPANY}>{t(`${NS}.studioOwnCompany`, "My organisation")}</option>
        <option value={ALL_COMPANIES}>{t(`${NS}.allCompanies`, "All companies")}</option>
        {companies.filter((company) => company.id !== ownTenantId).map((company) => (
          <option key={company.id} value={company.id}>{company.name}</option>
        ))}
    </FilledField>
  );
}

export function AllCompaniesTable({ companies, onOpen }: { companies: PlatformTenant[]; onOpen: (id: string) => void }) {
  const t = useT();
  if (companies.length === 0) return <StateBox tone="empty">{t(`${NS}.studioNoCompanies`, "No companies yet.")}</StateBox>;
  return (
    <section className={styles.card}>
      <h3 className={styles.cardTitle}><Building2 size={18} aria-hidden="true" />{t(`${NS}.allCompanies`, "All companies")}</h3>
      <PagedRows rows={companies}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead><tr><th>{t(`${NS}.studioCompany`, "Company")}</th><th>{t(`${NS}.studioStatus`, "Status")}</th><th>{t(`${NS}.studioMembers`, "Members")}</th></tr></thead>
          <tbody>
            {pageRows.map((company) => (
              <tr key={company.id}>
                <td><button type="button" className={styles.linkButton} onClick={() => onOpen(company.id)}>{company.name}</button></td>
                <td><span className={`${styles.badge} ${company.status === "active" ? styles.badgeOk : styles.badgeWarn}`}>{company.status}</span></td>
                <td>{company.member_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>{pager}</>)}</PagedRows>
    </section>
  );
}

/** Read-only view of another company's members and roles (GET …?tenantId=, platform operators only, audited). */
export function OtherCompanyAccess({ tenantId }: { tenantId: string }) {
  const t = useT();
  const query = `tenantId=${encodeURIComponent(tenantId)}`;
  const members = useResource<{ items: MemberRow[] }>(`/api/v1/access/members?${query}`, t(`${NS}.studioMembersFailed`, "Members could not be loaded."));
  const roles = useResource<{ items: RoleRow[] }>(`/api/v1/roles?${query}`, t(`${NS}.studioRolesFailed`, "Roles could not be loaded."));
  return (
    <>
      <p className={styles.help}>{t(`${NS}.studioReadOnly`, "Viewing another company. Its own administrators change its access; your view is recorded in the audit log.")}</p>
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>{t(`${NS}.studioRoles`, "Roles")}</h3>
        {roles.state.status === "loading" && <StateBox tone="loading">{t(`${NS}.studioLoading`, "Loading…")}</StateBox>}
        {roles.state.status === "error" && <StateBox tone="error" onRetry={roles.reload} retryLabel={t(`${NS}.studioRetry`, "Retry")}>{roles.state.message}</StateBox>}
        {roles.state.status === "ready" && (
          <PagedRows rows={roles.state.data.items}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead><tr><th>{t(`${NS}.studioRole`, "Role")}</th><th>{t(`${NS}.studioMembers`, "Members")}</th></tr></thead>
              <tbody>{pageRows.map((role) => <tr key={role.id}><td>{role.name}</td><td>{role.memberCount}</td></tr>)}</tbody>
            </table>
          </div>{pager}</>)}</PagedRows>
        )}
      </section>
      <section className={styles.card}>
        <h3 className={styles.cardTitle}>{t(`${NS}.studioMembers`, "Members")}</h3>
        {members.state.status === "loading" && <StateBox tone="loading">{t(`${NS}.studioLoading`, "Loading…")}</StateBox>}
        {members.state.status === "error" && <StateBox tone="error" onRetry={members.reload} retryLabel={t(`${NS}.studioRetry`, "Retry")}>{members.state.message}</StateBox>}
        {members.state.status === "ready" && (members.state.data.items.length === 0
          ? <StateBox tone="empty">{t(`${NS}.studioNoMembers`, "This company has no members yet.")}</StateBox>
          : (
            <PagedRows rows={members.state.data.items}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th>{t(`${NS}.studioName`, "Name")}</th><th>{t(`${NS}.studioEmail`, "Email")}</th><th>{t(`${NS}.studioRoles`, "Roles")}</th><th>{t(`${NS}.studioStatus`, "Status")}</th></tr></thead>
                <tbody>{pageRows.map((member) => (
                  <tr key={member.id}><td>{member.name}</td><td>{member.email ?? ""}</td><td>{member.roleNames.join(", ")}</td><td>{member.status}</td></tr>
                ))}</tbody>
              </table>
            </div>{pager}</>)}</PagedRows>
          ))}
      </section>
    </>
  );
}
