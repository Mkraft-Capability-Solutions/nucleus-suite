"use client";

import Link from "next/link";
import { DatabaseZap } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MODULE_CATALOG } from "@/lib/entitlements/catalog";
import BatchesTable, { type BatchesState } from "./BatchesTable";
import CleanupPanel from "./CleanupPanel";
import { listBatches, listTenants } from "./client";
import { ErrorBox, StateLine } from "./Field";
import { useDemoT } from "./i18n";
import { initialWizardState, type WizardState } from "./options";
import SeedWizard from "./SeedWizard";
import type { PlatformTenant } from "./types";
import styles from "./DemoData.module.css";
import wizardStyles from "./SeedWizard.module.css";

type TenantsState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; items: PlatformTenant[] };

function isoToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * Platform admin screen: seed realistic demo data into a tenant, preview it as a dry run,
 * and clean up demo or transactional data. The server enforces platform-admin access.
 */
export default function DemoDataConsole() {
  const { k, locale } = useDemoT();
  const modules = useMemo(() => MODULE_CATALOG.map((mod) => ({ key: mod.key, name: mod.name })), []);
  const defaults = useMemo(() => initialWizardState(modules.map((mod) => mod.key), isoToday()), [modules]);
  const [wizard, setWizard] = useState<WizardState>(defaults);
  const [tenants, setTenants] = useState<TenantsState>({ status: "loading" });
  const [batches, setBatches] = useState<BatchesState>({ status: "loading" });
  const [tenantVersion, setTenantVersion] = useState(0);
  const [batchVersion, setBatchVersion] = useState(0);
  const [seedOpen, setSeedOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void listTenants(k("err_tenants")).then((result) => {
      if (!active) return;
      setTenants(result.ok ? { status: "ready", items: result.data } : { status: "error", message: result.error.message });
    });
    return () => { active = false; };
  }, [tenantVersion, k]);

  useEffect(() => {
    let active = true;
    void listBatches(k("err_batches")).then((result) => {
      if (!active) return;
      setBatches(result.ok ? { status: "ready", items: result.data } : { status: "error", message: result.error.message });
    });
    return () => { active = false; };
  }, [batchVersion, k]);

  const reloadTenants = () => { setTenants({ status: "loading" }); setTenantVersion((v) => v + 1); };
  const reloadBatches = useCallback(() => { setBatches({ status: "loading" }); setBatchVersion((v) => v + 1); }, []);
  const tenantList = tenants.status === "ready" ? tenants.items : [];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{k("page_title")}</h1>
          <p className={styles.muted}>{k("page_lead")}</p>
        </div>
      </header>
      {tenants.status === "loading" && <StateLine tone="loading">{k("state_loading_tenants")}</StateLine>}
      {tenants.status === "error" && <ErrorBox message={tenants.message} onRetry={reloadTenants} retryLabel={k("action_retry")} />}
      {tenants.status === "ready" && tenantList.length === 0 && (
        <StateLine tone="empty">{k("empty_tenants_cta")} <Link href="/platform">{k("link_all_companies")}</Link></StateLine>
      )}
      <section className={styles.panel} aria-labelledby="demo-seed-launch-title">
        <div className={wizardStyles.launch}>
          <div>
            <h2 id="demo-seed-launch-title" className={styles.sectionTitle}>{k("seed_title")}</h2>
            <p className={styles.muted}>{k("seed_lead")}</p>
          </div>
          <button type="button" className={styles.btnPrimary} onClick={() => setSeedOpen(true)}>
            <DatabaseZap size={16} aria-hidden="true" />{k("action_open_wizard")}
          </button>
        </div>
      </section>
      <SeedWizard open={seedOpen} onClose={() => setSeedOpen(false)} state={wizard} setState={setWizard} tenants={tenantList} modules={modules} k={k} locale={locale} onRun={reloadBatches} />
      <BatchesTable state={batches} onReload={reloadBatches} k={k} locale={locale} />
      <CleanupPanel tenants={tenantList} k={k} locale={locale} onRun={reloadBatches} />
    </div>
  );
}
