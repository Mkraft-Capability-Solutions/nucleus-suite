"use client";

import type { ReactNode } from "react";
import { Banknote, Globe2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import type { EmployeeMasterView } from "@/lib/employee-master/contract";
import styles from "../EmployeeMasterPanel.module.css";
import type { EntitiesLoad } from "./hooks";
import { countryName, currencyName, ISO_COUNTRY_CODES, ISO_CURRENCY_CODES } from "./iso";
import { fieldPath, type CurrencyKey, type FieldErrors, type MasterDraft, type VisaKey } from "./model";
import { FormField, IsoSelect, NS, TextInput, ViewItem } from "./fields";

export type EditApi = {
  draft: MasterDraft;
  errors: FieldErrors;
  update: <K extends keyof MasterDraft>(key: K, value: MasterDraft[K], path: string) => void;
};

export function Section({ icon, title, hint, children }: { icon: ReactNode; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className={styles.section} aria-label={title}>
      <header className={styles.sectionHead}>
        <span className={styles.sectionIcon} aria-hidden="true">{icon}</span>
        <div>
          <h3 className={styles.sectionTitle}>{title}</h3>
          {hint && <p className={styles.sectionHint}>{hint}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}

/** Localized "Name (CODE)" for an ISO code, or null. */
export function useIsoText() {
  const { locale } = useTranslation();
  return {
    country: (code: string | null) => (code ? `${countryName(code, locale)} (${code})` : null),
    currency: (code: string | null) => (code ? `${currencyName(code, locale)} (${code})` : null),
  };
}

type IsoKey = Extract<CurrencyKey | VisaKey, "baseCurrency" | "payrollCurrency" | "payoutBankCurrency" | "homeCountry" | "hostCountry" | "taxResidencyCountry" | "visaIssuingCountry" | "passportIssuingCountry">;

/** One ISO select bound to the draft. */
export function IsoField({ edit, field, kind, required = false }: { edit: EditApi; field: IsoKey; kind: "region" | "currency"; required?: boolean }) {
  const { t } = useTranslation();
  const path = fieldPath(field);
  return (
    <FormField path={path} label={t(`${NS}.field_${field}`)} required={required} error={edit.errors[path]}>
      {(aria) => (
        <IsoSelect aria={aria} kind={kind} codes={kind === "region" ? ISO_COUNTRY_CODES : ISO_CURRENCY_CODES}
          value={edit.draft[field]} onChange={(value) => edit.update(field, value, path)} />
      )}
    </FormField>
  );
}

export function PaySection({ view, edit }: { view: EmployeeMasterView; edit: EditApi | null }) {
  const { t, locale } = useTranslation();
  const iso = useIsoText();
  const { currency } = view;
  const rate = currency.fxRateOverride === null ? null : new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }).format(currency.fxRateOverride);
  return (
    <Section icon={<Banknote size={16} />} title={t(`${NS}.section_pay`)} hint={t(`${NS}.section_pay_hint`)}>
      {edit ? (
        <div className={styles.grid}>
          <IsoField edit={edit} field="baseCurrency" kind="currency" />
          <IsoField edit={edit} field="payrollCurrency" kind="currency" />
          <IsoField edit={edit} field="payoutBankCurrency" kind="currency" />
          <FormField path="currency.fxRateOverride" label={t(`${NS}.field_fxRateOverride`)} error={edit.errors["currency.fxRateOverride"]} hint={t(`${NS}.fx_hint`)}>
            {(aria) => <TextInput aria={aria} type="number" step="any" value={edit.draft.fxRateOverride} onChange={(value) => edit.update("fxRateOverride", value, "currency.fxRateOverride")} />}
          </FormField>
        </div>
      ) : (
        <dl className={styles.dl}>
          <ViewItem label={t(`${NS}.field_baseCurrency`)} value={iso.currency(currency.baseCurrency)} />
          <ViewItem label={t(`${NS}.field_payrollCurrency`)} value={iso.currency(currency.payrollCurrency)} />
          <ViewItem label={t(`${NS}.field_payoutBankCurrency`)} value={iso.currency(currency.payoutBankCurrency)} hideEmpty />
          <ViewItem label={t(`${NS}.field_fxRateOverride`)} value={rate} hideEmpty={currency.baseCurrency === currency.payrollCurrency} />
          <ViewItem label={t(`${NS}.legacy_currency`)} value={iso.currency(currency.legacyCurrency)} />
        </dl>
      )}
    </Section>
  );
}

export function ExpatSection({ view, edit, entities }: { view: EmployeeMasterView; edit: EditApi | null; entities: EntitiesLoad }) {
  const { t } = useTranslation();
  const iso = useIsoText();
  const { visa } = view;
  const entityName = (id: string | null) => {
    if (!id) return null;
    if (entities.state !== "ready") return id;
    const entity = entities.items.find((item) => item.id === id);
    return entity ? `${entity.legal_name} (${entity.code})` : id;
  };

  if (!edit) {
    return (
      <Section icon={<Globe2 size={16} />} title={t(`${NS}.section_expat`)}>
        <dl className={styles.dl}>
          <ViewItem label={t(`${NS}.field_isExpatriate`)} value={visa.isExpatriate ? t(`${NS}.yes`) : t(`${NS}.no`)} />
          <ViewItem label={t(`${NS}.field_homeCountry`)} value={iso.country(visa.homeCountry)} />
          <ViewItem label={t(`${NS}.field_hostCountry`)} value={iso.country(visa.hostCountry)} hideEmpty={!visa.isExpatriate} />
          <ViewItem label={t(`${NS}.field_taxResidencyCountry`)} value={iso.country(visa.taxResidencyCountry)} />
          <ViewItem label={t(`${NS}.field_sponsorEntityId`)} value={entityName(visa.sponsorEntityId)} hideEmpty={!visa.isExpatriate} />
        </dl>
      </Section>
    );
  }

  const expat = edit.draft.isExpatriate;
  return (
    <Section icon={<Globe2 size={16} />} title={t(`${NS}.section_expat`)}>
      <label className={styles.switchRow}>
        <input type="checkbox" role="switch" checked={expat} aria-checked={expat}
          onChange={(event) => edit.update("isExpatriate", event.target.checked, "visa.isExpatriate")} />
        <span>{t(`${NS}.field_isExpatriate`)}</span>
      </label>
      {expat ? (
        <div className={styles.grid}>
          <IsoField edit={edit} field="homeCountry" kind="region" />
          <IsoField edit={edit} field="hostCountry" kind="region" required />
          <IsoField edit={edit} field="taxResidencyCountry" kind="region" />
          <FormField path="visa.sponsorEntityId" label={t(`${NS}.field_sponsorEntityId`)} error={edit.errors["visa.sponsorEntityId"]}
            hint={entities.state === "loading" ? t(`${NS}.entities_loading`) : entities.state === "error" ? t(`${NS}.entities_error`) : undefined}>
            {(aria) => (
              <select {...aria} value={edit.draft.sponsorEntityId} disabled={entities.state !== "ready"}
                onChange={(event) => edit.update("sponsorEntityId", event.target.value, "visa.sponsorEntityId")}>
                <option value="">{t(`${NS}.none_option`)}</option>
                {entities.state === "ready" && edit.draft.sponsorEntityId && !entities.items.some((item) => item.id === edit.draft.sponsorEntityId) && (
                  <option value={edit.draft.sponsorEntityId}>{edit.draft.sponsorEntityId}</option>
                )}
                {entities.state === "ready" && entities.items.map((item) => <option key={item.id} value={item.id}>{`${item.legal_name} (${item.code})`}</option>)}
              </select>
            )}
          </FormField>
        </div>
      ) : (
        <p className={styles.notice}>{t(`${NS}.expat_off`)}</p>
      )}
    </Section>
  );
}
