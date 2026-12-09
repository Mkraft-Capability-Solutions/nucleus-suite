"use client";

import { useEffect, useState, type ReactNode } from "react";
import { FilledFieldFrame } from "@/components/Common/FilledField";
import { useTranslation } from "@/context/I18nContext";
import { getJson } from "@/lib/client-api";
import { NS } from "./AnalyticsParts";
import styles from "../AnalyticsView.module.css";
import { userErrorMessage } from "@/lib/errors/user-message";

export type EmployeeOption = { id: string; label: string };
type PeopleRow = { id: string; employeeCode?: string; firstName?: string; lastName?: string; department?: string };

/** Searchable employee picker over GET /api/v1/people (server-side search, tenant scoped). */
export default function EmployeeSearch({ id, label, value, onChange, required = true, error, compact }: {
  id: string;
  /** Visible floating label (a resolved locale string). */
  label: ReactNode;
  value: EmployeeOption | null;
  onChange: (option: EmployeeOption | null) => void;
  required?: boolean;
  /** Validation message shown below the field and linked through aria-describedby. */
  error?: ReactNode;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<EmployeeOption[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      setStatus("loading");
      getJson(`/api/v1/people?search=${encodeURIComponent(query.trim())}&page=1&pageSize=20`)
        .then((body) => {
          if (cancelled) return;
          const rows = ((body as { data?: PeopleRow[] })?.data ?? []);
          setOptions(rows.map((row) => ({
            id: row.id,
            label: [row.employeeCode, [row.firstName, row.lastName].filter(Boolean).join(" "), row.department].filter(Boolean).join(" · "),
          })));
          setStatus("idle");
        })
        .catch((caught: unknown) => {
          if (cancelled) return;
          setLoadError(userErrorMessage(caught));
          setStatus("error");
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [query, open]);

  const listId = `${id}-options`;
  return (
    <div className={styles.picker}>
      <FilledFieldFrame id={id} label={label} required={required} error={error} compact={compact}
        hint={t(`${NS}.placeholder_search_employee`, "Search by name or employee code")}>
        {(control) => (
          <input {...control} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
            value={value && !open ? value.label : query}
            onFocus={() => setOpen(true)}
            onBlur={() => window.setTimeout(() => setOpen(false), 150)}
            onChange={(e) => { setQuery(e.target.value); onChange(null); setOpen(true); }} />
        )}
      </FilledFieldFrame>
      {open && (
        <ul id={listId} role="listbox" className={styles.pickerList}>
          {status === "loading" && <li className={styles.rowSub}>{t(`${NS}.text_loading`, "Loading...")}</li>}
          {status === "error" && <li className={styles.fieldError}>{loadError || t(`${NS}.error_people_load`, "Employees could not be loaded.")}</li>}
          {status === "idle" && options.length === 0 && <li className={styles.rowSub}>{t(`${NS}.text_no_employee_match`, "No employee matches this search.")}</li>}
          {status === "idle" && options.map((option) => (
            <li key={option.id} role="option" aria-selected={value?.id === option.id}>
              <button type="button" className={styles.pickerOption} onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onChange(option); setQuery(""); setOpen(false); }}>
                {option.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
