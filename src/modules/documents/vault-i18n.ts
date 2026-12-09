"use client";

import { useCallback, useMemo } from "react";
import { useTranslation } from "@/context/I18nContext";

/** Copy for the vault screen lives under this interface.json namespace in every locale. */
export const VAULT_NS = "modules.documents.Vault";

type Params = Record<string, string | number>;

export function useVaultText() {
  const { t, locale } = useTranslation();
  const tx = useCallback((key: string, params?: Params) => (params ? t(VAULT_NS, key, params) : t(VAULT_NS, key)), [t]);
  const formats = useMemo(() => {
    const dateFormat = new Intl.DateTimeFormat(locale || undefined, { day: "numeric", month: "short", year: "numeric" });
    const numberFormat = new Intl.NumberFormat(locale || undefined);
    return {
      date: (value: string | null | undefined) => {
        if (!value) return tx("none");
        const parsed = new Date(value.length === 10 ? `${value}T00:00:00` : value);
        return Number.isNaN(parsed.getTime()) ? value : dateFormat.format(parsed);
      },
      number: (value: number) => numberFormat.format(value),
    };
  }, [locale, tx]);
  /** A translated label for an open vocabulary value (e.g. a classification); the stored value when no key exists. */
  const txOr = useCallback((key: string, fallback: string) => { const value = tx(key); return !value || value === key || value.endsWith(key) ? fallback : value; }, [tx]);
  return { tx, txOr, ...formats };
}
