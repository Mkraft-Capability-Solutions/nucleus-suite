"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Building2, UserPlus } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import {
  DialogBody, DialogButton, DialogFrame, EmptyState, InlineError, KitDialog, SkeletonStack, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { NS, errorText, getData, postData, type ContractOption, type Loadable, type LocationOption, type Translate } from "./api";
import { WorkerSections, WorkerSummary, type WorkerErrors } from "./RegisterWorkerParts";
import { validateWorker, type WorkerForm } from "./validation";

/**
 * Register contract worker: contracts from GET /api/v1/contractors/contracts, sites from GET /api/v1/organization/locations,
 * submit to POST /api/v1/contractors/assignments with one Idempotency-Key per submit (reused on retry, renewed on edit).
 * Form archetype: numbered sections on the start side, the registration summary and checks on the end side.
 */

type Options = { contracts: ContractOption[]; locations: LocationOption[] };
const today = () => new Date().toISOString().slice(0, 10);
const EMPTY: WorkerForm = { personName: "", agencyId: "", contractId: "", category: "contract", role: "", dailyWage: "", uan: "", esicNumber: "", aadhaar: "", locationId: "", startsOn: today() };
const REQUIRED: ReadonlyArray<keyof WorkerForm> = ["personName", "role", "agencyId", "contractId", "locationId", "startsOn", "dailyWage"];
const TITLE_ID = "cw-register-title";

export default function RegisterWorkerDialog({ t, onClose, onRegistered }: { t: Translate; onClose: () => void; onRegistered: (name: string) => void }) {
  const { locale } = useTranslation();
  const [options, setOptions] = useState<Loadable<Options>>({ status: "loading" });
  const [form, setForm] = useState<WorkerForm>(EMPTY);
  const [errors, setErrors] = useState<WorkerErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);
  const dirty = form !== EMPTY;

  useEffect(() => {
    const controller = new AbortController();
    const failed = t(`${NS}.text_options_failed`, "Contracts and work sites could not be loaded.");
    Promise.all([
      getData<ContractOption[]>("/api/v1/contractors/contracts", failed, controller.signal),
      getData<{ items: LocationOption[] }>("/api/v1/organization/locations", failed, controller.signal),
    ]).then(([contracts, locations]) => setOptions({ status: "ready", data: { contracts: contracts.data, locations: locations.data.items ?? [] } }))
      .catch((error: unknown) => { if (!controller.signal.aborted) setOptions({ status: "error", message: errorText(error, failed) }); });
    return () => controller.abort();
  }, [t]);

  const close = () => {
    if (busy) return;
    if (dirty && !window.confirm(t(`${NS}.text_discard_confirm`, "Discard the details you entered?"))) return;
    onClose();
  };

  const agencies = useMemo(() => {
    if (options.status !== "ready") return [];
    const seen = new Map<string, string>();
    for (const c of options.data.contracts) if (!seen.has(c.agencyId)) seen.set(c.agencyId, c.agencyName ?? t(`${NS}.text_agency_unnamed`, "Unnamed agency"));
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [options, t]);
  const contracts = options.status === "ready" ? options.data.contracts.filter((c) => c.agencyId === form.agencyId) : [];
  const locations = options.status === "ready" ? options.data.locations : [];
  const usable = options.status === "ready" && agencies.length > 0 && locations.length > 0;

  const set = <K extends keyof WorkerForm>(name: K, value: WorkerForm[K]) => {
    keyRef.current = null;
    setServerError(null);
    setErrors((prev) => ({ ...prev, [name]: undefined }));
    setForm((prev) => {
      const next = { ...prev, [name]: value };
      if (name === "agencyId") next.contractId = "";
      return next;
    });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !usable) return;
    const found = validateWorker(t, form);
    setErrors(found);
    const first = Object.keys(found)[0];
    if (first) { document.getElementById(`cw-${first}`)?.focus(); return; }
    keyRef.current ??= crypto.randomUUID();
    setBusy(true);
    const body = {
      contractId: form.contractId, personName: form.personName.trim(), category: form.category, role: form.role.trim(), dailyWage: Number(form.dailyWage),
      uan: form.uan.trim(), esicNumber: form.esicNumber.trim(), aadhaar: form.aadhaar.trim(), locationId: form.locationId, startsOn: form.startsOn,
    };
    const result = await postData<{ name?: string }>("/api/v1/contractors/assignments", body, keyRef.current, t(`${NS}.text_register_failed`, "The worker could not be registered. Try again."));
    setBusy(false);
    if (result.status === "error") {
      setServerError(result.message);
      setErrors(result.fields as WorkerErrors);
      return;
    }
    onRegistered(form.personName.trim());
  };

  const live = validateWorker(t, form);
  const missing = REQUIRED.filter((name) => live[name]).length;
  const agencyName = agencies.find((a) => a.id === form.agencyId)?.name ?? null;
  const contract = contracts.find((c) => c.id === form.contractId) ?? null;
  const location = locations.find((l) => l.id === form.locationId) ?? null;
  const status = ((): FootStatusValue => {
    if (serverError) return { tone: "failed", text: serverError };
    if (options.status === "loading") return { tone: "loading", text: t(`${NS}.text_options_loading`, "Loading contracts and work sites…") };
    if (!usable) return { tone: "block", text: t(`${NS}.text_foot_blocked`, "Workers can be registered once an agency contract and a work site exist.") };
    if (Object.keys(live).length > 0) return { tone: "idle", text: t(`${NS}.text_foot_missing`, "Fill in the required details to register the worker.") };
    return { tone: "ready", text: t(`${NS}.text_foot_ready`, "Registers {name} with {agency} at {site}.", { name: form.personName.trim(), agency: agencyName ?? "", site: location?.name ?? "" }) };
  })();

  return (
    <KitDialog archetype="form" open onClose={close} labelledBy={TITLE_ID} busy={busy}>
      <DialogFrame titleId={TITLE_ID} icon={UserPlus} hue={3} onSubmit={(event) => void submit(event)} onClose={close} closeDisabled={busy}
        closeLabel={t(`${NS}.text_close`, "Close")}
        title={t(`${NS}.text_register_contract_worker`, "Register Contract Worker")}
        subtitle={t(`${NS}.text_register_subtitle`, "Adds the worker to an agency contract at a work site, with their category and daily wage.")}
        status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy} disabled={!usable}>
              {busy ? t(`${NS}.text_registering`, "Registering…") : t(`${NS}.text_register_worker`, "Register worker")}
            </DialogButton>
          </>
        )}>
        {options.status === "loading" && <DialogBody><SkeletonStack shapes={["title", "block", "block", "card", "block"]} label={t(`${NS}.text_options_loading`, "Loading contracts and work sites…")} /></DialogBody>}
        {options.status === "error" && <DialogBody><InlineError message={options.message} /></DialogBody>}
        {options.status === "ready" && !usable && (
          <DialogBody>
            <EmptyState icon={Building2} tone="warn"
              title={agencies.length === 0 ? t(`${NS}.text_no_contracts_title`, "No agency contract yet") : t(`${NS}.text_no_locations_title`, "No work site yet")}
              body={agencies.length === 0
                ? t(`${NS}.text_no_contracts`, "No agency contract exists yet. Create the agency and its contract before registering workers.")
                : t(`${NS}.text_no_locations`, "No work site exists yet. Add a location in the organisation masters first.")} />
          </DialogBody>
        )}
        {usable && (
          <DialogBody asideLabel={t(`${NS}.text_summary`, "Registration summary")}
            aside={<WorkerSummary form={form} t={t} locale={locale} agencyName={agencyName} contract={contract} location={location} missing={missing} />}>
            {serverError && <InlineError message={serverError} />}
            <WorkerSections form={form} errors={errors} set={set} t={t} agencies={agencies} contracts={contracts} locations={locations} locale={locale} />
          </DialogBody>
        )}
      </DialogFrame>
    </KitDialog>
  );
}
