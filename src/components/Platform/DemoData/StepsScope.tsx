"use client";

import { errorFor, errorText, fieldId } from "./Field";
import { CURRENCY_CODES, displayName, type StepProps } from "./StepsSetup";
import { toggle } from "./options";
import { DOCUMENT_KINDS, type CurrencyAssignment, type FxSource } from "./types";
import styles from "./DemoData.module.css";
import FilledField from "@/components/Common/FilledField";

export type ModuleOption = { key: string; name: string };

export function CurrencyStep({ state, update, errors, k, locale }: StepProps) {
  const currencyError = errorFor(errors, "currencies");
  return (
    <div className={styles.grid}>
      <fieldset className={`${styles.fieldset} ${styles.wide}`}>
        <legend className={styles.legend}>{k("label_multi_currency")}</legend>
        <div className={styles.radios}>
          <label className={styles.check}><input type="radio" name="multiCurrency" checked={!state.multiCurrency} onChange={() => update({ multiCurrency: false })} />{k("option_no")}</label>
          <label className={styles.check}><input type="radio" name="multiCurrency" checked={state.multiCurrency} onChange={() => update({ multiCurrency: true })} />{k("option_yes")}</label>
        </div>
        {!state.multiCurrency && <p className={styles.msg}>{k("hint_single_currency")}</p>}
      </fieldset>
      {state.multiCurrency && (
        <>
          <fieldset className={`${styles.fieldset} ${styles.wide}`} aria-describedby={currencyError ? "demo-data-currencies-msg" : undefined}>
            <legend className={styles.legend}>{k("label_currencies")}<span className={styles.req} aria-hidden="true">*</span></legend>
            <div className={styles.checks}>
              {CURRENCY_CODES.map((code) => (
                <label key={code} className={styles.check}>
                  <input type="checkbox" checked={state.currencies.includes(code)} onChange={(e) => update({ currencies: toggle(state.currencies, code, e.target.checked) })} />
                  {k("currency_option", { code, name: displayName(locale, "currency", code) })}
                </label>
              ))}
            </div>
            {currencyError && <span id="demo-data-currencies-msg" className={styles.err} role="alert">{k(currencyError.key)}</span>}
          </fieldset>
          <FilledField as="select" id={fieldId("assignment")} name="assignment" label={k("label_assignment")} required value={state.assignment} onChange={(e) => update({ assignment: e.target.value as CurrencyAssignment })}>
            <option value="entity">{k("assignment_entity")}</option>
            <option value="employee">{k("assignment_employee")}</option>
          </FilledField>
          <FilledField id={fieldId("splitPayPercent")} name="splitPayPercent" label={k("label_split_pay")} required hint={k("hint_split_pay")} error={errorText(k, errorFor(errors, "splitPayPercent"))}
            type="number" min={0} max={100} step={1} value={state.splitPayPercent} onChange={(e) => update({ splitPayPercent: e.target.value })} />
          <FilledField as="select" id={fieldId("fxSource")} name="fxSource" label={k("label_fx_source")} required value={state.fxSource} onChange={(e) => update({ fxSource: e.target.value as FxSource })}>
            <option value="stored">{k("fx_stored")}</option>
            <option value="manual">{k("fx_manual")}</option>
          </FilledField>
          {state.fxSource === "manual" && state.currencies.map((code) => (
            <FilledField key={code} id={fieldId(`rate_${code}`)} name={`rate_${code}`} label={k("label_rate", { currency: code })} required hint={k("hint_rate")} error={errorText(k, errorFor(errors, `rate_${code}`))}
              type="number" min={0} step="any" value={state.manualRates[code] ?? ""} onChange={(e) => update({ manualRates: { ...state.manualRates, [code]: e.target.value } })} />
          ))}
        </>
      )}
    </div>
  );
}

export function ModulesStep({ state, update, errors, k, modules }: StepProps & { modules: readonly ModuleOption[] }) {
  const moduleError = errorFor(errors, "modules");
  return (
    <div className={styles.grid}>
      <fieldset className={`${styles.fieldset} ${styles.wide}`} aria-describedby={moduleError ? "demo-data-modules-msg" : undefined}>
        <legend className={styles.legend}>{k("label_modules")}<span className={styles.req} aria-hidden="true">*</span></legend>
        <div className={styles.actions}>
          <button type="button" className={styles.btnGhost} onClick={() => update({ modules: modules.map((mod) => mod.key) })}>{k("action_select_all")}</button>
          <button type="button" className={styles.btnGhost} onClick={() => update({ modules: [] })}>{k("action_clear_all")}</button>
        </div>
        <div className={styles.checks}>
          {modules.map((mod) => (
            <label key={mod.key} className={styles.check}>
              <input type="checkbox" checked={state.modules.includes(mod.key)} onChange={(e) => update({ modules: toggle(state.modules, mod.key, e.target.checked) })} />
              {mod.name}
            </label>
          ))}
        </div>
        {moduleError && <span id="demo-data-modules-msg" className={styles.err} role="alert">{k(moduleError.key)}</span>}
      </fieldset>
      <fieldset className={`${styles.fieldset} ${styles.wide}`}>
        <legend className={styles.legend}>{k("label_documents")}</legend>
        <div className={styles.checks}>
          {DOCUMENT_KINDS.map((doc) => (
            <label key={doc} className={styles.check}>
              <input type="checkbox" checked={state.documents.includes(doc)} onChange={(e) => update({ documents: toggle(state.documents, doc, e.target.checked) })} />
              {k(`doc_${doc}`)}
            </label>
          ))}
        </div>
        <p className={styles.info}>{k("note_documents")}</p>
      </fieldset>
    </div>
  );
}
