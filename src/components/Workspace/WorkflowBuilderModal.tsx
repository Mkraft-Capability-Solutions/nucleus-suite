"use client";

import OverflowTabs, { overflowTabLabelClass } from "@/components/Common/OverflowTabs";
import { useCallback, useEffect, useState } from "react";
import { Pause, Play, Rocket, Save, Workflow as WorkflowIcon } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, EmptyState, InlineError, KitDialog, Pill, SkeletonStack, type FootStatusValue } from "@/components/ui/dialog-kit";
import styles from "./WorkflowBuilderModal.module.css";
import { failureMessage, readJson, sendJson, useT } from "./engagement-client";
import WorkflowStepInspector from "./WorkflowStepInspector";
import { StepCanvas, TraceResult } from "./WorkflowBuilderParts";
import { WF_NS, WORKFLOWS_PATH, toStepInput, type Catalogue, type Step, type Trace, type Workflow } from "./workflow-model";

/**
 * Workflow studio on /api/v1/workflows (kit "wizard" builder, 90% × 90%). Steps are edited locally and saved as a new
 * immutable version (PUT with If-Match = latestVersion); "Simulate" runs the server dry-run trace; activation goes
 * through /status and is refused by the server while the trace reports issues.
 */

const NS = WF_NS;
type ListEnvelope = { data: Workflow[]; meta: Catalogue };
type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; items: Workflow[]; catalogue: Catalogue };

export default function WorkflowBuilderModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { t } = useT();
  const [state, setState] = useState<State>({ status: "loading" });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ id: string; version: number; steps: Step[] } | null>(null);
  const [selected, setSelected] = useState(0);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const fetchState = useCallback(async (signal?: AbortSignal): Promise<State> => {
    const result = await readJson<ListEnvelope>(WORKFLOWS_PATH, signal);
    if (!result.ok) return { status: "error", message: failureMessage(result, t, t(`${NS}.text_load_failed`, "Workflows could not be loaded.")) };
    return { status: "ready", items: result.body?.data ?? [], catalogue: result.body.meta };
  }, [t]);
  const load = useCallback(async () => setState(await fetchState()), [fetchState]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const controller = new AbortController();
    fetchState(controller.signal).then(setState).catch(() => undefined);
    return () => controller.abort();
  }, [isOpen, fetchState]);

  const items = state.status === "ready" ? state.items : [];
  const active = items.find((item) => item.id === activeId) ?? items[0] ?? null;
  // Local edits belong to one stored version; once the server returns a newer one the draft restarts from it.
  const draft: Step[] = active ? (edit && edit.id === active.id && edit.version === active.latestVersion ? edit.steps : active.steps) : [];
  const setDraft = (steps: Step[]) => {
    if (active) setEdit({ id: active.id, version: active.latestVersion, steps });
  };
  const catalogue = state.status === "ready" ? state.catalogue : null;
  const dirty = active ? JSON.stringify(draft.map(toStepInput)) !== JSON.stringify(active.steps.map(toStepInput)) : false;

  const choose = (id: string) => {
    if (id !== active?.id && dirty && !window.confirm(t(`${NS}.text_discard_confirm`, "Discard the unsaved changes to this workflow?"))) return;
    setActiveId(id);
    setSelected(0);
    setTrace(null);
    setNotice(null);
  };
  const close = () => {
    if (busy !== null) return;
    if (dirty && !window.confirm(t(`${NS}.text_discard_confirm`, "Discard the unsaved changes to this workflow?"))) return;
    onClose();
  };

  const replace = (next: Workflow) => {
    setState((current) => (current.status === "ready" ? { ...current, items: current.items.map((item) => (item.id === next.id ? next : item)) } : current));
  };

  const save = async () => {
    if (!active) return;
    setBusy("save");
    const result = await sendJson<{ data: Workflow }>("PUT", `${WORKFLOWS_PATH}/${active.id}`, { steps: draft.map(toStepInput) }, { ifMatch: `"${active.latestVersion}"` });
    setBusy(null);
    if (!result.ok) return setNotice({ tone: "error", text: failureMessage(result, t, t(`${NS}.text_save_failed`, "The workflow could not be saved.")) });
    replace(result.body.data);
    setTrace(null);
    setNotice({ tone: "ok", text: t(`${NS}.text_saved`, "Saved as version {version}.", { version: result.body.data.latestVersion }) });
  };

  const simulate = async () => {
    if (!active) return;
    setBusy("trace");
    const result = await readJson<{ data: Trace }>(`${WORKFLOWS_PATH}/${active.id}/trace`);
    setBusy(null);
    if (!result.ok) return setNotice({ tone: "error", text: failureMessage(result, t, t(`${NS}.text_trace_failed`, "The simulation could not run.")) });
    setNotice(null);
    setTrace(result.body.data);
  };

  const setStatus = async (status: "active" | "draft") => {
    if (!active) return;
    setBusy("status");
    const result = await sendJson<{ data: Workflow }>("POST", `${WORKFLOWS_PATH}/${active.id}/status`, { status }, { ifMatch: `"${active.latestVersion}"` });
    setBusy(null);
    if (!result.ok) return setNotice({ tone: "error", text: failureMessage(result, t, t(`${NS}.text_status_failed`, "The status could not be changed.")) });
    replace(result.body.data);
    setNotice({ tone: "ok", text: status === "active" ? t(`${NS}.text_activated`, "Workflow activated.") : t(`${NS}.text_paused`, "Workflow moved back to draft.") });
  };

  const appendStep = () => {
    if (!catalogue || draft.length >= catalogue.maxSteps) return;
    setDraft([...draft, { type: "action", title: "", description: "", slaHours: null, operator: null }]);
    setSelected(draft.length);
  };

  const step = draft[selected];
  const notAvailable = t("common.not_available", "Not available");
  const status: FootStatusValue | null = notice
    ? { tone: notice.tone === "ok" ? "ready" : "failed", text: notice.text }
    : busy !== null
      ? { tone: "loading", text: busy === "save" ? t(`${NS}.text_saving`, "Saving a new version…") : busy === "trace" ? t(`${NS}.text_simulating`, "Running the simulation…") : t(`${NS}.text_status_changing`, "Changing the status…") }
      : !active
        ? null
        : dirty
          ? { tone: "warn", text: t(`${NS}.text_foot_dirty`, "Unsaved changes: Save version creates version {next}. Save before you simulate or activate.", { next: active.latestVersion + 1 }) }
          : trace && !trace.runnable
            ? { tone: "block", text: t(`${NS}.text_foot_blocked`, "The simulation found issues; fix them and save before activating.") }
            : active.status === "active"
              ? { tone: "ready", text: t(`${NS}.text_foot_active`, "Active: new requests follow version {version}.", { version: active.publishedVersion ?? active.latestVersion }) }
              : { tone: "idle", text: t(`${NS}.text_foot_draft`, "Simulate the saved version to check it, then activate it.") };

  return (
    <KitDialog archetype="wizard" open={isOpen} onClose={close} labelledBy="wf-title" busy={busy !== null}>
      {isOpen ? (
        <DialogFrame
          as="div"
          titleId="wf-title"
          title={t(`${NS}.text_heading`, "Workflow studio")}
          subtitle={active ? t(`${NS}.text_version`, "Version {latest}, published {published}", { latest: active.latestVersion, published: active.publishedVersion ?? notAvailable }) : t(`${NS}.text_subtitle`, "Design approval and automation steps, simulate them, then activate.")}
          icon={WorkflowIcon}
          hue={5}
          headerExtra={active ? <Pill tone={active.status === "active" ? "ok" : "neutral"}>{t(`${NS}.status_${active.status}`, active.status)}</Pill> : null}
          onClose={close}
          closeLabel={t(`${NS}.text_close`, "Close")}
          closeDisabled={busy !== null}
          progress={items.length > 0 && active ? (
            <OverflowTabs>
              {items.map((item) => (
                <button key={item.id} type="button" role="tab" aria-selected={item.id === active.id} title={item.name} onClick={() => choose(item.id)}>
                  <span className={overflowTabLabelClass}>{item.name}</span>
                  <span className={styles.tabStatus} data-status={item.status}>{t(`${NS}.status_${item.status}`, item.status)}</span>
                </button>
              ))}
            </OverflowTabs>
          ) : null}
          status={status}
          actions={active ? (
            <>
              <DialogButton icon={Play} onClick={() => void simulate()} disabled={busy !== null || dirty} busy={busy === "trace"} title={dirty ? t(`${NS}.text_save_first`, "Save the changes before simulating.") : undefined}>
                {t(`${NS}.text_simulate`, "Simulate")}
              </DialogButton>
              <DialogButton icon={Save} variant={dirty ? "primary" : "secondary"} intent="success" onClick={() => void save()} disabled={!dirty || busy !== null} busy={busy === "save"}>
                {t(`${NS}.text_save`, "Save version")}
              </DialogButton>
              <DialogButton icon={active.status === "active" ? Pause : Rocket} variant={dirty ? "secondary" : "primary"} disabled={busy !== null || dirty} busy={busy === "status"}
                onClick={() => void setStatus(active.status === "active" ? "draft" : "active")}>
                {active.status === "active" ? t(`${NS}.text_pause`, "Move to draft") : t(`${NS}.text_activate`, "Activate")}
              </DialogButton>
            </>
          ) : <DialogButton onClick={close}>{t(`${NS}.text_close`, "Close")}</DialogButton>}
        >
          <DialogBody
            asideWidth="lg"
            asideLabel={t(`${NS}.text_inspector`, "Step settings")}
            aside={step && catalogue ? (
              <WorkflowStepInspector step={step} index={selected} catalogue={catalogue} canEdit={busy === null}
                onChange={(next) => setDraft(draft.map((item, index) => (index === selected ? next : item)))}
                onDelete={() => { setDraft(draft.filter((_, index) => index !== selected)); setSelected(Math.max(0, selected - 1)); }} />
            ) : undefined}
          >
            {state.status === "loading" && <SkeletonStack shapes={["title", "card", "card", "card"]} label={t(`${NS}.text_loading`, "Loading workflows…")} />}
            {state.status === "error" && (
              <InlineError message={state.message} action={<DialogButton variant="ghost" onClick={() => { setState({ status: "loading" }); void load(); }}>{t(`${NS}.text_retry`, "Try again")}</DialogButton>} />
            )}
            {state.status === "ready" && items.length === 0 && <EmptyState icon={WorkflowIcon} hue={5} title={t(`${NS}.text_empty`, "No workflows are defined for this tenant yet.")} />}
            {state.status === "ready" && active && catalogue && (
              <>
                {active.description ? <p className={styles.description}>{active.description}</p> : null}
                <StepCanvas steps={draft} selected={selected} onSelect={setSelected} onAppend={appendStep} canAppend={busy === null && draft.length < catalogue.maxSteps} maxSteps={catalogue.maxSteps} t={t} />
                {trace && <TraceResult trace={trace} t={t} />}
              </>
            )}
          </DialogBody>
        </DialogFrame>
      ) : null}
    </KitDialog>
  );
}
