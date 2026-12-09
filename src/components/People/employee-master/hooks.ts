"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EmployeeMasterView } from "@/lib/employee-master/contract";
import {
  failureKey, loadEmployeeMaster, loadIdentityContext, loadLegalEntities, MASTER_CHANGED_EVENT, patchEmployeeMaster,
  type ApiFailure, type LegalEntityOption,
} from "./api";
import { buildPatch, canWriteMaster, draftFromView, mapServerIssues, validateDraft, type FieldErrors, type MasterDraft } from "./model";

export type MasterLoad =
  | { state: "loading" }
  | { state: "error"; failure: ApiFailure }
  | { state: "ready"; view: EmployeeMasterView };

/** Loads (and reloads on save events) the employee master for one record id. */
export function useEmployeeMaster(employeeId: string | null) {
  // The result is tagged with the request it answers; anything older reads as loading (no setState in the effect body).
  const [nonce, setNonce] = useState(0);
  const [result, setResult] = useState<{ key: string; load: MasterLoad } | null>(null);
  const requestKey = `${employeeId ?? ""}:${nonce}`;

  useEffect(() => {
    if (!employeeId) return undefined;
    let active = true;
    void loadEmployeeMaster(employeeId, nonce > 0).then((outcome) => {
      if (!active) return;
      setResult({ key: requestKey, load: ("data" in outcome) ? { state: "ready", view: outcome.data } : { state: "error", failure: outcome } });
    });
    return () => { active = false; };
  }, [employeeId, nonce, requestKey]);

  useEffect(() => {
    if (!employeeId) return undefined;
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== employeeId) return;
      void loadEmployeeMaster(employeeId).then((outcome) => { if ("data" in outcome) setResult({ key: requestKey, load: { state: "ready", view: outcome.data } }); });
    };
    window.addEventListener(MASTER_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(MASTER_CHANGED_EVENT, onChanged);
  }, [employeeId, requestKey]);

  const load: MasterLoad = result && result.key === requestKey ? result.load : { state: "loading" };
  const reload = useCallback(() => setNonce((value) => value + 1), []);
  const setView = useCallback((view: EmployeeMasterView) => setResult({ key: requestKey, load: { state: "ready", view } }), [requestKey]);
  return { load, reload, setView };
}

export type EntitiesLoad = { state: "loading" } | { state: "error" } | { state: "ready"; items: LegalEntityOption[] };

/** Sponsoring entities (legal entities of the tenant) and whether the caller may edit. */
export function useMasterReference() {
  const [entities, setEntities] = useState<EntitiesLoad>({ state: "loading" });
  const [canWrite, setCanWrite] = useState(false);
  useEffect(() => {
    let active = true;
    void loadLegalEntities().then((result) => { if (active) setEntities("data" in result ? { state: "ready", items: result.data } : { state: "error" }); });
    void loadIdentityContext().then((result) => { if (active) setCanWrite(("data" in result) && canWriteMaster(result.data)); });
    return () => { active = false; };
  }, []);
  return { entities, canWrite };
}

export type SaveOutcome = { kind: "saved"; view: EmployeeMasterView } | { kind: "unchanged" } | { kind: "invalid" } | { kind: "failed"; failure: ApiFailure };

/** Edit-mode state: draft, field errors, one Idempotency-Key per logical submit (reused on retry). */
export function useMasterEditor(employeeId: string, view: EmployeeMasterView) {
  const [draft, setDraft] = useState<MasterDraft>(() => draftFromView(view));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);
  const keyRef = useRef<string | null>(null);

  const update = useCallback(<K extends keyof MasterDraft>(key: K, value: MasterDraft[K], path: string) => {
    keyRef.current = null; // A changed payload is a new logical submit.
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!current[path]) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
  }, []);

  const updateCustom = useCallback((key: string, value: string | boolean | null) => {
    keyRef.current = null;
    setDraft((current) => ({ ...current, custom: { ...current.custom, [key]: value } }));
    setErrors((current) => {
      const path = `customFields.${key}`;
      if (!current[path]) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
  }, []);

  const validate = useCallback(() => {
    const found = validateDraft(view, draft);
    setErrors(found);
    return found;
  }, [view, draft]);

  const submit = useCallback(async (): Promise<SaveOutcome> => {
    const found = validateDraft(view, draft);
    setErrors(found);
    if (Object.keys(found).length) return { kind: "invalid" };
    const patch = buildPatch(view, draft);
    if (!patch) return { kind: "unchanged" };
    keyRef.current ??= crypto.randomUUID();
    setPending(true);
    const result = await patchEmployeeMaster(employeeId, patch, keyRef.current);
    setPending(false);
    if ("data" in result) {
      keyRef.current = null;
      return { kind: "saved", view: result.data };
    }
    if (failureKey(result) === "validation") setErrors(mapServerIssues(result.details));
    if (failureKey(result) === "versionConflict") keyRef.current = null;
    return { kind: "failed", failure: result };
  }, [employeeId, view, draft]);

  const dirty = buildPatch(view, draft) !== null;
  return { draft, errors, pending, dirty, update, updateCustom, validate, submit };
}
