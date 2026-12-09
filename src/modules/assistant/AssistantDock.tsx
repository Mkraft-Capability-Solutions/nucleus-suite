"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  Activity, ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronDown, Copy, CornerDownRight, ExternalLink, GripVertical, Maximize2, Mic, Minimize2,
  PanelRight, PictureInPicture2, ShieldCheck, Square, SquarePen, ThumbsDown, ThumbsUp, TriangleAlert, Volume2, VolumeX, X,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useTranslation } from "@/context/I18nContext";
import { useNucleusSession } from "@/context/NucleusSessionProvider";
import { ActionMenu, cx, theme } from "@/design/redesign/ui";
import styles from "./AssistantDock.module.css";
import own from './AssistantDock.module.css';
import { userErrorMessage } from "@/lib/errors/user-message";

/**
 * Nucleus AI in the redesigned shell: the same assistant as the classic Neural Intelligence panel
 * (QuantumCopilot) and the full cockpit (NucleusAiPage), in three forms:
 *   pill      "Ask, create, analyze", bottom centre, movable by its grip;
 *   float     a card that grows out of the pill (and can be expanded to a large centred view);
 *   docked    a full-height panel on the right.
 *
 * What it does, all through the existing services:
 *   - typed questions → /api/assistant (policy answers with their sources);
 *   - live voice → NucleusSessionProvider (Gemini Live: speaks and listens, mute, live level meter);
 *     while live, typed text goes into the same session;
 *   - tools the voice assistant calls: figures from /api/v1/ai/nucleus/analyze (each with its origin),
 *     screens it opened, and the tool trace;
 *   - drafted actions (apply leave, …) shown field by field, written only when confirmed (or said "confirm");
 *   - context suggestions for the screen in use; read aloud, copy, feedback; Esc closes and ends the call.
 */

type Mode = "pill" | "float" | "docked";
type Turn = { id: string; role: "user" | "assistant"; text: string; sources?: string[] };
type Point = { x: number; y: number };
type SourceLike = { value: unknown; available: boolean; message?: string; origin?: string };

const POSITION_KEY = "nucleus_assistant_position";
const MODE_KEY = "nucleus_assistant_docked";

// Typed questions are answered from the policy register; figures and actions come through a voice call.
const NS = "modules.assistant.AssistantDock";
const SUGGESTIONS: Record<string, string[]> = {
  attendance: ["sug_shift_grace", "sug_overnight", "sug_compoff"],
  leaves: ["sug_compoff", "sug_late_arrivals", "sug_attendance_grace"],
  payroll: ["sug_loan_limits", "sug_attendance_grace", "sug_overnight"],
};
const DEFAULT_SUGGESTIONS = ["sug_attendance_grace", "sug_loan_limits", "sug_compoff", "sug_overnight"];

const isSourceLike = (value: unknown): value is SourceLike => typeof value === "object" && value !== null && "available" in value && "value" in value;
const humanKey = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, (character) => character.toUpperCase());

function readPosition(): Point | null {
  try { const value = JSON.parse(localStorage.getItem(POSITION_KEY) ?? "null"); return value && typeof value.x === "number" && typeof value.y === "number" ? value : null; } catch { return null; }
}

function Logo({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={styles.logo}>
      <defs>
        <linearGradient id="nucleus-ai-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" className={styles.logoStop1} /><stop offset="0.5" className={styles.logoStop2} /><stop offset="1" className={styles.logoStop3} />
        </linearGradient>
      </defs>
      <path fill="url(#nucleus-ai-logo)" d="M12 1.5c.6 4.9 3.1 8.9 9.5 10.5-6.4 1.6-8.9 5.6-9.5 10.5-.6-4.9-3.1-8.9-9.5-10.5C8.9 10.4 11.4 6.4 12 1.5Z" />
    </svg>
  );
}

/** A live level meter: the bars follow whoever is speaking (pink for you, green for the assistant). */
function LevelMeter({ getLevels, active }: { getLevels: () => { user: number; assistant: number }; active: boolean }) {
  const [levels, setLevels] = useState({ user: 0, assistant: 0 });
  useEffect(() => {
    if (!active) return;
    let frame = 0;
    const loop = () => { setLevels(getLevels()); frame = requestAnimationFrame(loop); };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [active, getLevels]);
  const speaking = levels.assistant > 0.05;
  const level = active ? Math.max(levels.user, levels.assistant) : 0;
  const shape = [0.35, 0.55, 0.8, 1, 0.7, 0.45, 0.6, 0.9, 1, 0.75, 0.5, 0.3];
  return (
    <span className={cx(styles.meter, speaking ? styles.meterAssistant : styles.meterUser)} aria-hidden="true">
      {shape.map((weight, index) => <span key={index} className={own.dynHeight} style={{ '--ic-1': `${Math.max(3, Math.min(20, 3 + level * 40 * weight))}px` }} />)}
    </span>
  );
}

export default function AssistantDock({ open, onOpenChange, activeTab, onNavigate }: {
  open: boolean; onOpenChange: (open: boolean) => void; activeTab?: string; onNavigate?: (tab: string) => void;
}) {
  const { user } = useAuth() as unknown as { user?: { name?: string } | null };
  const { t: translate, locale } = useTranslation();
  const t = (key: string, params?: Record<string, string | number>) => translate(NS, key, params);
  const firstName = (user?.name ?? "").split(" ")[0] || t("greeting_fallback_name");
  const session = useNucleusSession();
  const [docked, setDocked] = useState(() => { try { return localStorage.getItem(MODE_KEY) === "1"; } catch { return false; } });
  const [expanded, setExpanded] = useState(false);
  const [position, setPosition] = useState<Point | null>(() => (typeof window === "undefined" ? null : readPosition()));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [feedback, setFeedback] = useState<Record<string, "up" | "down">>({});
  const [copied, setCopied] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [showActivity, setShowActivity] = useState(false);
  // Voice turns already in this conversation (the session keeps its own list).
  const voiceBase = useRef(0);
  const drag = useRef<{ start: Point; origin: Point; moved: boolean } | null>(null);
  const pillRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mode: Mode = !open ? "pill" : docked ? "docked" : "float";
  const live = session.status === "live";
  const connecting = session.status === "connecting";

  useEffect(() => { try { localStorage.setItem(MODE_KEY, docked ? "1" : "0"); } catch { /* storage blocked */ } }, [docked]);
  useEffect(() => { if (open) window.setTimeout(() => inputRef.current?.focus(), 240); }, [open, docked]);

  // Other parts of the app open or toggle the assistant with these events.
  useEffect(() => {
    const show = () => onOpenChange(true);
    const toggle = () => onOpenChange(!open);
    window.addEventListener("nucleus:open_copilot", show);
    window.addEventListener("nucleus:toggle_copilot", toggle);
    return () => { window.removeEventListener("nucleus:open_copilot", show); window.removeEventListener("nucleus:toggle_copilot", toggle); };
  }, [open, onOpenChange]);

  // Closing ends a live call, so the microphone is never left open.
  async function close() {
    onOpenChange(false);
    setExpanded(false);
    if (live || connecting) await session.disconnect();
    if (typeof window !== "undefined") window.speechSynthesis?.cancel();
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && open) void close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Follow the conversation unless the person has scrolled up.
  const voiceTurns = (session.turns ?? []).slice(voiceBase.current);
  useEffect(() => {
    if (atBottom) listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy, voiceTurns.length, session.draft, session.analysis]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- dragging the pill ---------- */
  function onGripDown(event: ReactPointerEvent<HTMLButtonElement>) {
    const rect = pillRef.current?.getBoundingClientRect();
    if (!rect) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { start: { x: event.clientX, y: event.clientY }, origin: { x: rect.left, y: rect.top }, moved: false };
  }
  function onGripMove(event: ReactPointerEvent<HTMLButtonElement>) {
    const state = drag.current;
    const rect = pillRef.current?.getBoundingClientRect();
    if (!state || !rect) return;
    const dx = event.clientX - state.start.x, dy = event.clientY - state.start.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) state.moved = true;
    setPosition({ x: Math.min(Math.max(8, state.origin.x + dx), window.innerWidth - rect.width - 8), y: Math.min(Math.max(8, state.origin.y + dy), window.innerHeight - rect.height - 8) });
  }
  function onGripUp() {
    if (drag.current?.moved && position) { try { localStorage.setItem(POSITION_KEY, JSON.stringify(position)); } catch { /* storage blocked */ } }
    drag.current = null;
  }
  function onGripKey(event: React.KeyboardEvent<HTMLButtonElement>) {
    const step = event.shiftKey ? 40 : 12;
    const moves: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } };
    const move = moves[event.key];
    const rect = pillRef.current?.getBoundingClientRect();
    if (!move || !rect) return;
    event.preventDefault();
    const next = { x: Math.min(Math.max(8, rect.left + move.x), window.innerWidth - rect.width - 8), y: Math.min(Math.max(8, rect.top + move.y), window.innerHeight - rect.height - 8) };
    setPosition(next);
    try { localStorage.setItem(POSITION_KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
  }

  /* ---------- talking ---------- */
  async function send(text?: string) {
    const query = (text ?? input).trim();
    if (!query || busy) return;
    setInput("");
    setAtBottom(true);
    if (!open) onOpenChange(true);
    // In a live call, typed text goes into the same conversation the voice assistant is having.
    if (live) { session.sendText(query); return; }
    setTurns((list) => [...list, { id: crypto.randomUUID(), role: "user", text: query }]);
    setBusy(true);
    try {
      const response = await fetch("/api/assistant", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ message: query }) });
      const data = await response.json().catch(() => null);
      // Never show raw server text or a status number: one localized, actionable message.
      if (!response.ok) throw new Error(t("error_status"));
      setTurns((list) => [...list, { id: crypto.randomUUID(), role: "assistant", text: data?.answer || t("no_answer"), sources: Array.isArray(data?.sources) ? data.sources : undefined }]);
    } catch (error) {
      setTurns((list) => [...list, { id: crypto.randomUUID(), role: "assistant", text: userErrorMessage(error) }]);
    } finally {
      setBusy(false);
    }
  }
  async function toggleCall() {
    try {
      if (live || connecting) await session.disconnect();
      else { voiceBase.current = session.turns.length; await session.connect(); }
    } catch { /* the session shows its own notice */ }
  }
  function newChat() {
    setTurns([]);
    setFeedback({});
    voiceBase.current = session.turns.length;
  }
  function readAloud(turn: Turn) {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth) return;
    if (reading === turn.id) { synth.cancel(); setReading(null); return; }
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(turn.text);
    utterance.onend = () => setReading(null);
    setReading(turn.id);
    synth.speak(utterance);
  }
  async function copy(turn: Turn) {
    try { await navigator.clipboard.writeText(turn.text); setCopied(turn.id); window.setTimeout(() => setCopied(null), 1500); } catch { /* clipboard blocked */ }
  }

  const suggestions = (SUGGESTIONS[activeTab ?? ""] ?? DEFAULT_SUGGESTIONS).map((key) => t(key));
  const figures = session.analysis ? Object.entries(session.analysis.result).filter(([, value]) => isSourceLike(value)) as Array<[string, SourceLike]> : [];
  const statusLine = connecting ? t("status_connecting") : live ? t("status_live") : session.status === "error" ? t("status_unavailable") : null;
  const empty = turns.length === 0 && voiceTurns.length === 0;

  // Where the floating card sits: above the pill's spot, kept on screen.
  const floatStyle = position && mode === "float" && !expanded
    ? { "--ic-1": `${Math.min(Math.max(12, position.x + 150 - 210), window.innerWidth - 432)}px`, "--ic-2": `${Math.max(12, Math.min(position.y + 52 - 640, window.innerHeight - 652))}px` }
    : undefined;
  const pillStyle = position ? { "--ic-1": `${position.x}px`, "--ic-2": `${position.y}px` } : undefined;

  const assistantTools = (turn: Turn) => (
    <div className={styles.reactions}>
      <button type="button" aria-label={t("helpful")} aria-pressed={feedback[turn.id] === "up"} onClick={() => setFeedback((value) => ({ ...value, [turn.id]: "up" }))}><ThumbsUp size={14} /></button>
      <button type="button" aria-label={t("not_helpful")} aria-pressed={feedback[turn.id] === "down"} onClick={() => setFeedback((value) => ({ ...value, [turn.id]: "down" }))}><ThumbsDown size={14} /></button>
      <button type="button" aria-label={copied === turn.id ? t("copied") : t("copy")} onClick={() => void copy(turn)}>{copied === turn.id ? <Check size={14} /> : <Copy size={14} />}</button>
      <button type="button" aria-label={reading === turn.id ? t("stop_reading") : t("read_aloud")} aria-pressed={reading === turn.id} onClick={() => readAloud(turn)}><Volume2 size={14} /></button>
      {feedback[turn.id] && <span className={styles.thanks}>{t("feedback_thanks")}</span>}
    </div>
  );

  const conversation = (
    <>
      {live && <div className={styles.liveSeam} aria-hidden="true" />}
      <header className={styles.head}>
        <ActionMenu label={t("options")} align="start" trigger={<span className={styles.brand}><Logo size={20} /><span>{t("brand")}</span><ChevronDown size={14} aria-hidden="true" /></span>} actions={[
          { label: t("new_chat"), icon: SquarePen, onSelect: newChat },
          { label: live || connecting ? t("end_call") : t("start_call"), icon: Mic, onSelect: () => void toggleCall() },
          ...(onNavigate ? [{ label: t("open_full"), icon: ExternalLink, onSelect: () => { onNavigate("nucleus_ai"); void close(); } }] : []),
        ]} />
        <div className={styles.headTools}>
          <button type="button" className={styles.tool} title={t("new_chat")} aria-label={t("new_chat")} onClick={newChat}><SquarePen size={17} /></button>
          {!docked && <button type="button" className={styles.tool} title={expanded ? t("smaller") : t("expand")} aria-label={expanded ? t("make_smaller") : t("expand_assistant")} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>}
          <button type="button" className={styles.tool} title={docked ? t("float") : t("dock_right")} aria-label={docked ? t("float_assistant") : t("dock_assistant")} aria-pressed={docked} onClick={() => { setDocked(!docked); setExpanded(false); }}>
            {docked ? <PictureInPicture2 size={17} /> : <PanelRight size={17} />}
          </button>
          <button type="button" className={styles.tool} title={t("close_esc")} aria-label={t("close_assistant")} onClick={() => void close()}><X size={18} /></button>
        </div>
      </header>

      {(statusLine || session.session) && (
        <div className={cx(styles.callBar, live && styles.callBarLive)} role="status">
          <span className={cx(styles.callDot, live && styles.callDotLive, connecting && styles.callDotConnecting)} aria-hidden="true" />
          <span className={styles.callText}>{statusLine ?? t("status_ended")}{session.session ? ` · ${session.session.model}` : ""}</span>
          {live && <LevelMeter getLevels={session.getLevels} active={live} />}
          {live && <button type="button" className={styles.callButton} aria-pressed={session.isMuted} onClick={session.toggleMute}>{session.isMuted ? <><VolumeX size={13} />{t("unmute")}</> : <><Volume2 size={13} />{t("mute")}</>}</button>}
          {(live || connecting) && <button type="button" className={cx(styles.callButton, styles.callEnd)} onClick={() => void toggleCall()}><Square size={11} />{t("end")}</button>}
        </div>
      )}
      {session.notice && <p className={styles.notice} role="status"><TriangleAlert size={14} aria-hidden="true" />{session.notice}</p>}
      {session.session && !session.session.transcriptRecorded && live && <p className={styles.noticeQuiet}>{t("transcript_not_kept")}</p>}

      <div className={styles.body} ref={listRef} aria-live="polite" onScroll={(event) => { const el = event.currentTarget; setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 40); }}>
        <div className={styles.greeting}>
          <p><strong>{t("greeting_hi", { name: firstName })}</strong></p>
          <p>{t("greeting_intro")}</p>
          {empty && <p>{t("greeting_prompt")}</p>}
        </div>
        {empty && (
          <ul className={styles.suggestions}>
            {suggestions.map((suggestion, index) => (
              <li key={suggestion} className={own.dynAnimationDelay} style={{ '--ic-2': `${120 + index * 60}ms` }}>
                <button type="button" className={styles.suggestion} onClick={() => void send(suggestion)}><CornerDownRight size={16} aria-hidden="true" /><span>{suggestion}</span></button>
              </li>
            ))}
          </ul>
        )}

        {turns.map((turn) => (
          <div key={turn.id} className={cx(styles.turn, turn.role === "user" ? styles.user : styles.assistant)}>
            <div className={styles.bubble}>{turn.text}</div>
            {turn.role === "assistant" && turn.sources?.length ? (
              <div className={styles.sources}>
                {turn.sources.map((source) => <span key={source} className={styles.source} title={t("source_title")}><ShieldCheck size={12} aria-hidden="true" />{source}</span>)}
              </div>
            ) : null}
            {turn.role === "assistant" && assistantTools(turn)}
          </div>
        ))}

        {voiceTurns.map((turn, index) => (
          <div key={`voice-${index}`} className={cx(styles.turn, turn.role === "user" ? styles.user : styles.assistant)}>
            <span className={styles.voiceTag}><Volume2 size={10} aria-hidden="true" />{t("voice_tag")}</span>
            <div className={styles.bubble}>{turn.text}</div>
            {turn.role === "assistant" && assistantTools({ id: `voice-${index}`, role: "assistant", text: turn.text })}
          </div>
        ))}

        {busy && <div className={cx(styles.turn, styles.assistant)}><div className={styles.thinking}><Logo size={16} /><span /><span /><span /><em>{t("checking")}</em></div></div>}

        {/* Figures from the latest analysis, each with the record it came from */}
        {session.analysis && figures.length > 0 && (
          <section className={styles.card} aria-label={t("latest_analysis")}>
            <header className={styles.cardHead}><Activity size={14} aria-hidden="true" /><span>{t("latest_analysis")}</span><code>{session.analysis.tool}</code></header>
            <div className={styles.figures}>
              {figures.map(([key, entry]) => (
                <div key={key} className={cx(styles.figure, (!entry.available || entry.value === null) && styles.figureMissing)}>
                  <span className={styles.figureLabel}>{humanKey(key)}</span>
                  <span className={styles.figureValue}>{!entry.available || entry.value === null ? t("figure_not_recorded") : typeof entry.value === "number" ? new Intl.NumberFormat(locale || undefined).format(entry.value) : typeof entry.value === "string" ? entry.value : Array.isArray(entry.value) ? t("figure_rows", { count: entry.value.length }) : t("figure_recorded")}</span>
                  {(entry.origin || entry.message) && <span className={styles.figureOrigin}>{entry.available ? entry.origin : entry.message}</span>}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Screens the assistant opened */}
        {session.screens.length > 0 && (
          <section className={styles.card} aria-label={t("screens_opened")}>
            <header className={styles.cardHead}><ExternalLink size={14} aria-hidden="true" /><span>{t("screens_heading")}</span></header>
            <ul className={styles.screens}>
              {session.screens.map((screen) => (
                <li key={screen.moduleId}>
                  <button type="button" className={styles.screen} onClick={() => window.dispatchEvent(new CustomEvent("nucleus:navigate_tab", { detail: screen.moduleId }))}>
                    <span>{screen.label}</span><ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* A drafted action: nothing is written until it is confirmed */}
        {session.draft && (
          <section className={cx(styles.card, styles.draft)} aria-label={t("draft_aria")}>
            <header className={styles.cardHead}><ShieldCheck size={14} aria-hidden="true" /><span>{t("draft_heading")}</span><span className={styles.draftTag}>{t("draft_tag")}</span></header>
            <p className={styles.draftSummary}>{session.draft.action.summary}</p>
            <dl className={styles.fields}>
              {session.draft.fields.map((field) => (
                <div key={field.name}>
                  <dt>{field.label}{field.origin === "default" && <em> {t("form_default")}</em>}</dt>
                  <dd>{typeof field.value === "object" ? JSON.stringify(field.value) : String(field.value)}</dd>
                </div>
              ))}
            </dl>
            <div className={styles.draftActions}>
              <button data-intent="success" type="button" className={styles.confirm} onClick={() => void session.confirmDraft()}><Check size={15} />{t("confirm_submit")}</button>
              <button type="button" className={styles.cancel} onClick={session.cancelDraft}><X size={15} />{t("cancel")}</button>
              {live && <span className={styles.sayHint}>{t("say_confirm")}</span>}
            </div>
          </section>
        )}
        {session.draftResult && <p className={styles.result} role="status"><Check size={14} aria-hidden="true" />{session.draftResult}</p>}

        {/* What the assistant called, in order */}
        {session.trace.length > 0 && (
          <section className={styles.activity}>
            <button type="button" className={styles.activityToggle} aria-expanded={showActivity} onClick={() => setShowActivity(!showActivity)}>
              <Activity size={13} aria-hidden="true" />{t("steps_taken", { count: session.trace.length })}<ChevronDown size={13} className={cx(showActivity && styles.rotated)} aria-hidden="true" />
            </button>
            {showActivity && (
              <ul className={styles.trace}>
                {session.trace.map((entry) => (
                  <li key={`${entry.tool}-${entry.at}`}>
                    <code>{entry.tool}</code>
                    <span className={cx(styles.outcome, styles[`outcome_${entry.outcome}`])}>{translate(`${NS}.outcome_${entry.outcome}`, entry.outcome)}</span>
                    {entry.detail && <span className={styles.traceDetail}>{entry.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>

      {!atBottom && <button type="button" className={styles.jump} aria-label={t("scroll_latest")} onClick={() => { setAtBottom(true); listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" }); }}><ArrowDown size={16} /></button>}

      <div className={styles.composerWrap}>
        {!empty && (
          <div className={styles.chips}>
            {suggestions.slice(0, 3).map((suggestion) => <button key={suggestion} type="button" className={styles.chip} onClick={() => void send(suggestion)}>{suggestion}</button>)}
          </div>
        )}
        <div className={cx(styles.composer, live && styles.composerLive)}>
          <textarea ref={inputRef} rows={2} value={input} placeholder={live ? t("placeholder_live") : t("placeholder")} aria-label={t("message_aria")} onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(); } }} />
          <div className={styles.composerBar}>
            <span className={styles.status}>{live ? t("live_call") : connecting ? t("connecting") : t("composer_hint")}</span>
            <button type="button" className={cx(styles.tool, (live || connecting) && styles.micLive)} aria-label={live || connecting ? t("end_call") : t("start_call")} title={live || connecting ? t("end_call") : t("talk")} aria-pressed={live} onClick={() => void toggleCall()}>
              {live ? <Square size={14} /> : <Mic size={17} />}
            </button>
            <button type="button" className={styles.sendButton} aria-label={t("send")} disabled={!input.trim() || busy} onClick={() => void send()}><ArrowUp size={16} /></button>
          </div>
        </div>
        <p className={styles.disclaimer}>{t("disclaimer")}</p>
      </div>
    </>
  );

  return (
    <div className={theme.scope}>
      {/* Screen edge glow while a voice call is live */}
      {live && <div className={styles.aura} aria-hidden="true" />}

      {/* The pill: on the page while the assistant is closed */}
      <div ref={pillRef} className={cx(styles.pill, mode !== "pill" && styles.pillHidden, position && own.pillPlaced)} style={pillStyle}>
        <button type="button" className={styles.grip} aria-label={t("grip_aria")} title={t("grip_title")} onPointerDown={onGripDown} onPointerMove={onGripMove} onPointerUp={onGripUp} onPointerCancel={onGripUp} onKeyDown={onGripKey}><GripVertical size={16} /></button>
        <button type="button" className={styles.pillBody} onClick={() => onOpenChange(true)} aria-label={t("open_assistant")}>
          <span className={styles.pillGlow} aria-hidden="true" />
          <Logo size={18} /><span className={styles.pillText}>{live ? t("pill_listening") : t("pill_idle")}</span>
          {live && <LevelMeter getLevels={session.getLevels} active={live} />}
        </button>
      </div>

      {/* Floating card (or expanded) */}
      {expanded && mode === "float" && <div className={styles.scrim} aria-hidden="true" onClick={() => setExpanded(false)} />}
      <section className={cx(styles.panel, styles.float, expanded && styles.expanded, mode === "float" && styles.open, position && mode === "float" && !expanded && own.floatPlaced)} style={floatStyle} aria-label={t("brand")} aria-hidden={mode !== "float"} role="dialog">
        {mode === "float" && conversation}
      </section>

      {/* Docked to the right */}
      <aside className={cx(styles.panel, styles.dock, mode === "docked" && styles.open)} aria-label={t("brand")} aria-hidden={mode !== "docked"}>
        {mode === "docked" && conversation}
      </aside>
    </div>
  );
}
