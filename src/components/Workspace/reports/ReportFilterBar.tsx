"use client";

import { FilledField } from "@/components/Common/FilledField";
import { useTranslation } from "@/context/I18nContext";
import type { ReportFilterKey } from "@/lib/reports/types";
import { FILTER_INPUT_TYPE } from "./model";
import type { ReportLookups } from "./reportsApi";
import styles from "./ReportsView.module.css";

export type FilterValues = Partial<Record<ReportFilterKey, string>>;

type Props = {
  filters: readonly ReportFilterKey[];
  required: readonly ReportFilterKey[];
  values: FilterValues;
  lookups: ReportLookups | null;
  rangeInvalid: boolean;
  onChange: (key: ReportFilterKey, value: string) => void;
};

/**
 * One field per filter the report declares: month / date pickers for the period and range, a select for the legal
 * entity, department and location when the organisation's own list is known, a text field otherwise.
 */
export default function ReportFilterBar({ filters, required, values, lookups, rangeInvalid, onChange }: Props) {
  const { t } = useTranslation();
  const label = (key: ReportFilterKey) => t(`reports.filters.${key}`);
  const needs = new Set<ReportFilterKey>(required);

  return (
    <div className={styles.filterGrid}>
      {filters.map((key) => {
        const value = values[key] ?? "";
        const common = { id: `report-filter-${key}`, label: label(key), compact: true, required: needs.has(key), value } as const;
        const missing = needs.has(key) && value === "";
        const rangeError = rangeInvalid && (key === "to") ? t("reports.run.range_order") : undefined;
        const error = rangeError ?? (missing ? t("reports.run.required") : undefined);
        const inputType = FILTER_INPUT_TYPE[key];
        if (inputType) {
          return (
            <FilledField key={key} {...common} type={inputType} error={error}
              max={key === "from" ? values.to || undefined : undefined} min={key === "to" ? values.from || undefined : undefined}
              onChange={(event) => onChange(key, event.target.value)} />
          );
        }
        const options = key === "legalEntityId" ? lookups?.legalEntities.map((entity) => ({ value: entity.id, text: entity.name }))
          : key === "department" ? lookups?.departments.map((name) => ({ value: name, text: name }))
            : key === "location" ? lookups?.locations.map((name) => ({ value: name, text: name })) : undefined;
        if (options && options.length > 0) {
          return (
            <FilledField key={key} {...common} as="select" error={error} onChange={(event) => onChange(key, event.target.value)}>
              <option value="">{t("reports.filters.all")}</option>
              {options.map((option) => <option key={option.value} value={option.value}>{option.text}</option>)}
            </FilledField>
          );
        }
        return <FilledField key={key} {...common} type="search" error={error} onChange={(event) => onChange(key, event.target.value)} />;
      })}
    </div>
  );
}
