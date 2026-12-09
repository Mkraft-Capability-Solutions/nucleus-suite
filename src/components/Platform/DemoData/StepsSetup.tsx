"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { usePhotoEditor } from "@/components/PhotoEditor/usePhotoEditor";
import { readFileAsDataUrl } from "./client";
import { errorFor, errorText, fieldId } from "./Field";
import LegalEntitySelect from "./LegalEntitySelect";
import type { DemoT } from "./i18n";
import { COUNTRY_CODES, COUNTRY_CURRENCY, LIMITS, LOGO_MIME_TYPES, logoError, toggle, type FieldError, type WizardState } from "./options";
import { COMPANY_DOMAINS, type CompanyDomain, type PlatformTenant } from "./types";
import styles from "./DemoData.module.css";
import FilledField from "@/components/Common/FilledField";

export type StepProps = {
  state: WizardState;
  update: (patch: Partial<WizardState>) => void;
  errors: readonly FieldError[];
  k: DemoT;
  locale: string;
};

export function displayName(locale: string, type: "region" | "currency", code: string): string {
  try {
    return new Intl.DisplayNames([locale], { type }).of(code) ?? code;
  } catch {
    return code;
  }
}

export const CURRENCY_CODES = [...new Set(Object.values(COUNTRY_CURRENCY))];

export function CompanyStep({ state, update, errors, k, locale, tenants }: StepProps & { tenants: readonly PlatformTenant[] }) {
  const [logoMsg, setLogoMsg] = useState<string | null>(null);
  const photoEditor = usePhotoEditor();
  const onLogo = async (picked: File | undefined) => {
    setLogoMsg(null);
    if (!picked) return update({ logo: null });
    // Raster logos open in the on-device editor; SVG passes through unchanged.
    const file = await photoEditor.editIfImage(picked, { kind: "photo", accept: LOGO_MIME_TYPES.join(","), maxBytes: LIMITS.logoMaxBytes });
    if (!file) return;
    const problem = logoError(file);
    if (problem) { setLogoMsg(problem); return update({ logo: null }); }
    try {
      update({ logo: await readFileAsDataUrl(file) });
    } catch {
      setLogoMsg("err_logo_read");
    }
  };
  const logoError_ = logoMsg ? { field: "logo", key: logoMsg } : undefined;
  return (
    <div className={styles.grid}>
      <div className={styles.f}>
        <FilledField as="select" id={fieldId("tenantSlug")} name="tenantSlug" label={k("label_tenant")} required error={errorText(k, errorFor(errors, "tenantSlug"))}
          value={state.tenantSlug} onChange={(e) => update({ tenantSlug: e.target.value })}>
          <option value="">{k("label_choose")}</option>
          {tenants.map((tenant) => <option key={tenant.id} value={tenant.slug}>{tenant.name}</option>)}
        </FilledField>
        {tenants.length === 0 && <span className={styles.msg}>{k("empty_tenants_cta")} <Link href="/platform">{k("link_all_companies")}</Link></span>}
      </div>
      <FilledField as="select" id={fieldId("companyDomain")} name="companyDomain" label={k("label_domain")} required value={state.companyDomain} onChange={(e) => update({ companyDomain: e.target.value as CompanyDomain })}>
        {COMPANY_DOMAINS.map((domain) => <option key={domain} value={domain}>{k(`domain_${domain}`)}</option>)}
      </FilledField>
      <FilledField id={fieldId("emailDomain")} name="emailDomain" label={k("label_email_domain")} hint={k("hint_email_domain")} error={errorText(k, errorFor(errors, "emailDomain"))}
        maxLength={253} inputMode="url" autoComplete="off" value={state.emailDomain} onChange={(e) => update({ emailDomain: e.target.value })} />
      <fieldset className={`${styles.fieldset} ${styles.wide}`} aria-describedby={errorFor(errors, "countries") ? "demo-data-countries-msg" : undefined}>
        <legend className={styles.legend}>{k("label_countries")}<span className={styles.req} aria-hidden="true">*</span></legend>
        <div className={styles.checks}>
          {COUNTRY_CODES.map((code) => (
            <label key={code} className={styles.check}>
              <input type="checkbox" checked={state.countries.includes(code)} onChange={(e) => update({ countries: toggle(state.countries, code, e.target.checked) })} />
              {displayName(locale, "region", code)}
            </label>
          ))}
        </div>
        {errorFor(errors, "countries") && <span id="demo-data-countries-msg" className={styles.err} role="alert">{k("err_countries")}</span>}
      </fieldset>
      <fieldset className={`${styles.fieldset} ${styles.wide}`}>
        <legend className={styles.legend}>{k("label_entity")}</legend>
        <div className={styles.radios}>
          <label className={styles.check}><input type="radio" name="entityMode" checked={state.entityMode === "existing"} onChange={() => update({ entityMode: "existing" })} />{k("entity_existing")}</label>
          <label className={styles.check}><input type="radio" name="entityMode" checked={state.entityMode === "new"} onChange={() => update({ entityMode: "new" })} />{k("entity_new")}</label>
        </div>
        <div className={styles.grid}>
          {state.entityMode === "existing" ? (
            <LegalEntitySelect name="entityId" label={k("label_legal_entity")} hint={k("hint_entity_id")} tenantId={tenants.find((tenant) => tenant.slug === state.tenantSlug)?.id ?? null} value={state.entityId} error={errorFor(errors, "entityId")} onChange={(id) => update({ entityId: id })} emptyOption={k("label_choose")} k={k} />
          ) : (
            <FilledField id={fieldId("entityName")} name="entityName" label={k("label_entity_name")} required error={errorText(k, errorFor(errors, "entityName"))}
              maxLength={220} value={state.entityName} onChange={(e) => update({ entityName: e.target.value })} />
          )}
        </div>
      </fieldset>
      <FilledField id={fieldId("logo")} name="logo" className={styles.wide} label={<>{k("label_logo")}<span className={styles.opt}>{k("label_optional")}</span></>}
        hint={k("hint_logo")} error={errorText(k, logoError_)} type="file" accept=".png,.svg,.jpg,.jpeg,image/png,image/svg+xml,image/jpeg" onChange={(e) => void onLogo(e.target.files?.[0])} />
      {photoEditor.editor}
      {state.logo && (
        <div className={`${styles.f} ${styles.wide}`}>
          <Image className={styles.logoPreview} alt={k("alt_logo_preview")} src={state.logo} width={160} height={80} unoptimized />
          <div className={styles.actions}><button data-intent="danger" type="button" className={styles.btnGhost} onClick={() => update({ logo: null })}>{k("action_remove_logo")}</button></div>
        </div>
      )}
    </div>
  );
}

export function PeopleStep({ state, update, errors, k }: StepProps) {
  const numberField = (name: "headcount" | "femalePercent" | "historyMonths" | "expatPercent", label: string, hint: string, max: number) => (
    <FilledField id={fieldId(name)} name={name} label={label} required hint={hint} error={errorText(k, errorFor(errors, name))}
      type="number" inputMode="numeric" min={0} max={max} step={1} value={state[name]} onChange={(e) => update({ [name]: e.target.value })} />
  );
  const rows = state.departments;
  const setRow = (index: number, patch: Partial<(typeof rows)[number]>) => update({ departments: rows.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
  const deptError = errorFor(errors, "departments");
  return (
    <div className={styles.grid}>
      {numberField("headcount", k("label_headcount"), k("hint_headcount"), 5000)}
      {numberField("femalePercent", k("label_female_percent"), k("hint_percent"), 100)}
      <FilledField id={fieldId("joiningFrom")} name="joiningFrom" label={k("label_joining_from")} required error={errorText(k, errorFor(errors, "joiningFrom"))}
        type="date" value={state.joiningFrom} onChange={(e) => update({ joiningFrom: e.target.value })} />
      <FilledField id={fieldId("joiningTo")} name="joiningTo" label={k("label_joining_to")} required error={errorText(k, errorFor(errors, "joiningTo"))}
        type="date" value={state.joiningTo} onChange={(e) => update({ joiningTo: e.target.value })} />
      {numberField("historyMonths", k("label_history_months"), k("hint_history_months"), 36)}
      {numberField("expatPercent", k("label_expat_percent"), k("hint_percent"), 100)}
      <fieldset className={`${styles.fieldset} ${styles.wide}`} aria-describedby={deptError ? "demo-data-departments-msg" : undefined}>
        <legend className={styles.legend}>{k("label_department_mix")}<span className={styles.opt}>{k("label_optional")}</span></legend>
        <p className={styles.msg}>{k("hint_department_mix")}</p>
        {rows.map((row, index) => (
          <div key={index} className={styles.rowLine}>
            <FilledField compact label={k("aria_department_name", { n: index + 1 })} value={row.name} onChange={(e) => setRow(index, { name: e.target.value })} />
            <FilledField compact label={k("aria_department_share", { n: index + 1 })} type="number" min={0} max={100} step={1} value={row.percent} onChange={(e) => setRow(index, { percent: e.target.value })} />
            <button data-intent="danger" type="button" className={styles.btnGhost} onClick={() => update({ departments: rows.filter((_, i) => i !== index) })}>{k("action_remove")}</button>
          </div>
        ))}
        <div className={styles.actions}>
          <button type="button" className={styles.btnGhost} onClick={() => update({ departments: [...rows, { name: "", percent: "" }] })}>{k("action_add_department")}</button>
        </div>
        {deptError && <span id="demo-data-departments-msg" className={styles.err} role="alert">{k(deptError.key)}</span>}
      </fieldset>
    </div>
  );
}
