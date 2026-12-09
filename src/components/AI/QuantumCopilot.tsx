"use client";

import { useTranslation } from '@/context/I18nContext';
import React, { useState, useEffect, useId, useRef } from "react";
import { Sparkles, X, Minimize2, Maximize2, PictureInPicture2 } from "lucide-react";
import { useNucleusSession } from "@/context/NucleusSessionProvider";
import styles from "./QuantumCopilot.module.css";
import { DraftCard } from "./DraftCard";
import { NucleusOrb, type OrbState } from "./NucleusOrb";
import { publishNavigateAndFill } from "@/lib/ai/action-bus";
import { CopilotTimeline, type CitationDetail, type ChatDataBlock, type MessageTurn } from "./CopilotTimeline";
import { CopilotComposer } from "./CopilotComposer";
import { CopilotIsland } from "./CopilotIsland";
import { useCopilotLayout } from "./useCopilotLayout";
import { useFocusTrap } from "./useFocusTrap";
import own from './QuantumCopilot.module.css';
import { userErrorMessage } from "@/lib/errors/user-message";

interface ChatReply {
  answer: string;
  data: ChatDataBlock[];
  navigate: { tab: string; domain?: string; sub: string; label: string } | null;
  /** An action the assistant prepared; shown as a confirmation card, never submitted automatically. */
  draft?: { action: string; args: Record<string, unknown> } | null;
  /** NAVIGATE_AND_FILL for a register form, published on the action bus. */
  fill?: { screen: string; label: string; values: Record<string, string> } | null;
}

interface QuantumCopilotProps {
  isOpen?: boolean;
  onClose?: () => void;
  activeDomain?: string;
  activeTab?: string;
  onNavigate?: (tab: string, domain?: string, sub?: string) => void;
  /** Current sub-screen and record shown behind the panel, sent as context. */
  activeSub?: string;
  entityId?: string;
  /** Company selected in the shell; the server re-checks it against the caller's scope. */
  activeCompanyId?: string | null;
  /** Ctrl/⌘+K toggles the assistant. Off in the redesigned shell, where Ctrl+K is search. */
  shortcutEnabled?: boolean;
}

// Contextual suggestions for the screen behind the assistant.
const CONTEXT_DIRECTIVES: Record<string, string[]> = {
  attendance: [
    "Explain the 15-minute shift grace rule",
    "Show my attendance summary and overtime hours",
    "Raise a missing-punch correction for yesterday",
  ],
  leaves: [
    "What is my current leave balance?",
    "Explain the Compensatory Off 60-day expiry rule",
    "Apply casual leave for tomorrow",
  ],
  payroll: [
    "Show recent payroll runs and anomaly findings",
    "Explain employee loan borrowing ceiling",
    "Show the company loan ledger",
  ],
};
const DEFAULT_DIRECTIVES = [
  "Explain 15-minute attendance grace rule",
  "Show workforce attendance and overtime hours",
  "Show my recent payslips",
  "Explain employee loan borrowing limits",
];
/** Soundwave bands: [minimum, maximum, gain] in px. */
const SOUNDWAVE = [[4, 24, 22], [6, 28, 26], [9, 32, 30], [12, 36, 34], [8, 26, 24], [5, 18, 16], [7, 22, 20], [11, 34, 32], [13, 38, 36], [10, 28, 26], [6, 20, 18], [4, 16, 14]] as const;

/**
 * Nucleus Assistant. Desktop: a docked, resizable canvas that splits the workspace. Below 1024px: a bottom sheet
 * (peek / full). With the canvas closed during a voice session: a "Dynamic Island" pill with a live caption.
 */
export function QuantumCopilot({
  isOpen: controlledIsOpen,
  onClose,
  activeDomain = "core_hr",
  activeTab = "dashboard",
  onNavigate,
  activeSub,
  entityId,
  activeCompanyId = null,
  shortcutEnabled = true,
}: QuantumCopilotProps) {
  const { t } = useTranslation();
  const {
    status,
    turns: liveTurns,
    draft,
    draftResult,
    confirmDraft,
    cancelDraft,
    proposeDraft,
    wakeListening,
    connect,
    disconnect,
    sendText: sendVoiceText,
    getLevels,
    greeting,
  } = useNucleusSession();

  const [isOpen, setIsOpen] = useState(controlledIsOpen ?? false);
  const [inputVal, setInputVal] = useState("");
  const [isSubmittingText, setIsSubmittingText] = useState(false);
  const [chatMessages, setChatMessages] = useState<MessageTurn[]>([
    {
      id: "initial-welcome",
      role: "assistant",
      // Replaced at render by the personal greeting (see timelineMessages); kept empty so no fixed copy is stored.
      text: "",
    },
  ]);
  const sessionIdRef = useRef<string>(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()));
  // Kept for the policy-citation detail view; set when a citation chip is chosen.
  const [, setSelectedCitation] = useState<CitationDetail | null>(null);

  const [userLevel, setUserLevel] = useState(0);
  const [assistantLevel, setAssistantLevel] = useState(0);
  const animFrame = useRef<number | null>(null);
  const dialogueEndRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const statusId = useId();
  const layout = useCopilotLayout(isOpen);
  useFocusTrap(panelRef, isOpen && !layout.isDesktop);

  useEffect(() => {
    if (controlledIsOpen !== undefined) setIsOpen(controlledIsOpen);
  }, [controlledIsOpen]);

  // Close handler: always cleanly stops the audio stream.
  const handleClose = async () => {
    setIsOpen(false);
    if (onClose) onClose();
    if (status === "live" || status === "connecting") await disconnect();
  };
  /** Collapse to the island: the canvas closes but a running voice session keeps going. */
  const handleMinimize = () => {
    setIsOpen(false);
    if (onClose) onClose();
  };
  const closeRef = useRef(handleClose);
  useEffect(() => {
    closeRef.current = handleClose;
  });

  useEffect(() => {
    const handleOpen = () => setIsOpen(true);
    const handleToggle = () => setIsOpen((prev) => !prev);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (shortcutEnabled && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsOpen((prev) => !prev);
      }
      if (e.key === "Escape" && isOpen) void closeRef.current();
    };
    window.addEventListener("nucleus:open_copilot", handleOpen);
    window.addEventListener("nucleus:toggle_copilot", handleToggle);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("nucleus:open_copilot", handleOpen);
      window.removeEventListener("nucleus:toggle_copilot", handleToggle);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, shortcutEnabled]);

  // Focus moves into the canvas on open and back to where it came from on close.
  useEffect(() => {
    if (isOpen) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    }
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (target && target.isConnected) target.focus({ preventScroll: true });
    return undefined;
  }, [isOpen]);

  // Sync live voice turns into the timeline.
  useEffect(() => {
    if (liveTurns.length > 0) {
      const latestLive = liveTurns.map((turn, idx) => ({ id: `live-${idx}-${turn.role}`, role: turn.role, text: turn.text, isVoice: true }));
      setChatMessages((prev) => [...prev.filter((m) => !m.isVoice), ...latestLive]);
    }
  }, [liveTurns]);

  // Audio reactivity loop. Runs while connecting too: the microphone is already capturing, so the orb reacts to
  // the person's voice from the moment of activation, not only once the socket is live.
  useEffect(() => {
    if (status !== "live" && status !== "connecting") {
      setUserLevel(0);
      setAssistantLevel(0);
      if (animFrame.current) cancelAnimationFrame(animFrame.current);
      return;
    }
    let isRunning = true;
    const loop = () => {
      if (!isRunning) return;
      const levels = getLevels();
      setUserLevel(levels.user);
      setAssistantLevel(levels.assistant);
      animFrame.current = requestAnimationFrame(loop);
    };
    animFrame.current = requestAnimationFrame(loop);
    return () => {
      isRunning = false;
      if (animFrame.current) cancelAnimationFrame(animFrame.current);
    };
  }, [status, getLevels]);

  useEffect(() => {
    dialogueEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [chatMessages, isSubmittingText]);

  // Called directly in the click: connect() starts the microphone and speaker before any await.
  const handleToggleMic = async () => {
    if (status === "live" || status === "connecting") await disconnect();
    else await connect();
  };

  const currentDirectives = CONTEXT_DIRECTIVES[activeTab] || DEFAULT_DIRECTIVES;
  // The opening line greets the person by name; a voice session shows its own (spoken) greeting instead.
  const hasVoiceTurns = chatMessages.some((m) => m.isVoice);
  const timelineMessages = chatMessages
    .filter((m) => !(hasVoiceTurns && m.id === "initial-welcome"))
    .map((m) => (m.id === "initial-welcome" ? { ...m, text: greeting } : m));

  const handleSendText = async (textToSend?: string) => {
    const query = (textToSend || inputVal).trim();
    if (!query || isSubmittingText) return;
    setInputVal("");
    layout.setSheet("full");
    if (status === "live") {
      sendVoiceText(query);
      return;
    }
    setChatMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "user", text: query }]);
    setIsSubmittingText(true);
    try {
      const history = chatMessages
        .filter((m) => m.id !== "initial-welcome" && m.text)
        .slice(-12)
        .map((m) => ({ role: m.role, text: m.text.slice(0, 4000) }));
      const res = await fetch("/api/v1/assistant/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: query,
          sessionId: sessionIdRef.current,
          activeCompanyId,
          history,
          context: { activeTab, activeDomain, activeSub, entityId, locale: document.documentElement.lang || undefined },
        }),
      });
      const payload = (await res.json().catch(() => null)) as { data?: ChatReply; error?: { message?: string } } | null;
      if (!res.ok || !payload?.data) throw new Error(payload?.error?.message || t("components.AI.QuantumCopilot.text_request_failed", "The assistant could not answer right now."));
      const reply = payload.data;
      if (reply.navigate && onNavigate) onNavigate(reply.navigate.tab, reply.navigate.domain, reply.navigate.sub);
      // The card only appears when the prepared values pass validation; otherwise the answer explains what is missing.
      if (reply.draft) proposeDraft(reply.draft.action, reply.draft.args);
      if (reply.fill) publishNavigateAndFill(reply.fill.screen, reply.fill.values, "fill_form");
      setChatMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: reply.answer || (reply.navigate ? t("components.AI.QuantumCopilot.text_opened", "Opened {label}.").replace("{label}", reply.navigate.label) : ""),
          data: reply.data.length > 0 ? reply.data : undefined,
          opened: reply.navigate?.label,
        },
      ]);
    } catch (e: unknown) {
      const err = userErrorMessage(e);
      setChatMessages((prev) => [...prev, { id: crypto.randomUUID(), role: "assistant", text: err }]);
    } finally {
      setIsSubmittingText(false);
    }
  };

  const isLive = status === "live";
  const isConnecting = status === "connecting";
  const isSpeaking = assistantLevel > 0.05;
  const isUserSpeaking = userLevel > 0.05;
  const activeLevel = Math.max(userLevel, assistantLevel);
  // Optimistic listening: while the session connects the orb already shows listening (the badge still says Connecting…).
  const orbState: OrbState = isLive ? (isSpeaking ? "speaking" : "listening") : isConnecting ? "listening" : wakeListening ? "wake" : "idle";
  const assistantName = t("components.AI.QuantumCopilot.text_nucleus_assistant", "Nucleus Volt Assistant");
  const statusText = isLive
    ? isSpeaking
      ? t("components.AI.QuantumCopilot.text_assistant_speaking", "Nucleus Volt Assistant is speaking")
      : isUserSpeaking
        ? t("components.AI.QuantumCopilot.text_listening_voice", "Listening…")
        : t("components.AI.QuantumCopilot.text_live_speak", "Live — speak freely")
    : isConnecting
      ? t("components.AI.QuantumCopilot.text_connecting", "Connecting…")
      : t("components.AI.QuantumCopilot.text_scope_subtitle", "Think it. Say it. Done.");

  if (!isOpen) {
    if (!isLive && !isConnecting) return null;
    const lastTurn = liveTurns[liveTurns.length - 1];
    return <CopilotIsland orbState={orbState} level={activeLevel} caption={lastTurn?.text || statusText} onExpand={() => setIsOpen(true)} />;
  }

  const isPeek = !layout.isDesktop && layout.sheet === "peek";
  const panelClass = [
    styles.canvas,
    layout.isDesktop ? styles.canvasDocked : styles.sheet,
    isPeek ? styles.sheetPeek : "",
    layout.isDesktop && layout.isWide ? styles.canvasWide : "",
    layout.isDesktop ? own.sized : "",
  ].join(" ");

  return (
    <>
    {!layout.isDesktop && <div className={styles.sheetScrim} aria-hidden="true" onClick={() => void handleClose()} />}
    <section
      ref={panelRef}
      className={panelClass}
      role="dialog"
      aria-modal={layout.isDesktop ? undefined : true}
      aria-label={assistantName}
      aria-describedby={statusId}
      data-state={orbState}
      style={layout.isDesktop ? { '--ic-1': `${layout.width}px` } : undefined}
    >
      {layout.isDesktop ? (
        <div
          className={styles.resizeHandle}
          role="separator"
          aria-orientation="vertical"
          aria-label={t("components.AI.QuantumCopilot.aria-label_resize", "Resize the assistant")}
          aria-valuenow={layout.width}
          aria-valuemin={layout.minWidth}
          aria-valuemax={Math.round(layout.maxWidth)}
          tabIndex={0}
          {...layout.resizeHandlers}
        />
      ) : (
        <button
          type="button"
          className={styles.sheetHandle}
          aria-expanded={!isPeek}
          aria-label={isPeek ? t("components.AI.QuantumCopilot.aria-label_sheet_expand", "Show the conversation") : t("components.AI.QuantumCopilot.aria-label_sheet_peek", "Shrink the assistant")}
          {...layout.sheetHandlers}
        >
          <span aria-hidden="true" />
        </button>
      )}

      <header className={styles.canvasHeader}>
        <button
          type="button"
          className={styles.headerOrb}
          onClick={() => void handleToggleMic()}
          title={isLive ? "Active: Click to Stop Listening" : "Inactive: Click to Start Speaking"}
          aria-label={isLive ? "Stop Listening" : "Start Speaking"}
          aria-pressed={isLive || isConnecting}
        >
          {(isLive || isConnecting) && <span className={styles.orbRing} aria-hidden="true" />}
          <NucleusOrb size={48} level={activeLevel} state={orbState} />
        </button>
        <div className={styles.headerTitleSection}>
          <div className={styles.systemTitleRow}>
            <h2 className={styles.systemTitle}>{assistantName}</h2>
            {/* Status: "Connecting…" while the voice session opens; "Live" with a shining green dot once it is live. */}
            {isConnecting && <span className={`${styles.versionBadge} ${styles.statusConnecting}`} role="status">{t("components.AI.QuantumCopilot.text_connecting_badge", "Connecting…")}</span>}
            {isLive && (
              <span className={`${styles.versionBadge} ${styles.statusLive}`} role="status">
                <span className={styles.liveDot} aria-hidden="true" />
                {t("components.AI.QuantumCopilot.text_live", "Live")}
              </span>
            )}
          </div>
          <span id={statusId} className={styles.systemSubtext} aria-live="polite">
            <span className={`${styles.statusIndicatorDot} ${isLive ? styles.statusIndicatorDotLive : isConnecting ? styles.statusIndicatorDotConnecting : ""}`} aria-hidden="true" />
            {statusText}
          </span>
        </div>
        <div className={styles.headerControls}>
          {layout.isDesktop && (
            <button
              type="button"
              className={styles.controlBtn}
              onClick={layout.toggleWide}
              title={layout.isWide ? "Collapse View" : "Expand View"}
              aria-label={t("components.AI.QuantumCopilot.aria-label_toggle_expand", "Toggle Expand")}
              aria-pressed={layout.isWide}
            >
              {layout.isWide ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
            </button>
          )}
          {(isLive || isConnecting) && (
            <button
              type="button"
              className={styles.controlBtn}
              onClick={handleMinimize}
              title={t("components.AI.QuantumCopilot.title_minimise_island", "Keep talking in the island")}
              aria-label={t("components.AI.QuantumCopilot.title_minimise_island", "Keep talking in the island")}
            >
              <PictureInPicture2 size={16} aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className={styles.controlBtn}
            onClick={() => void handleClose()}
            title={t("components.AI.QuantumCopilot.title_close_esc", "Close (Esc)")}
            aria-label={t("components.AI.QuantumCopilot.aria-label_close", "Close")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className={styles.voiceStrip}>
        <span className={styles.acousticPromptText}>
          {isLive ? (
            isSpeaking ? (
              t("components.AI.QuantumCopilot.text_assistant_answering", "Nucleus Volt Assistant is answering…")
            ) : (
              <>
                <span className={styles.listeningMark}>{t("components.AI.QuantumCopilot.text_listening", "● Listening")}</span> {t("components.AI.QuantumCopilot.text_click_to_stop", "— Click to Stop")}
              </>
            )
          ) : wakeListening ? (
            t("components.AI.QuantumCopilot.text_say_hey_nucleus", "Say “Hey Nucleus” — or tap the orb")
          ) : (
            t("components.AI.QuantumCopilot.text_click_to_speak_assistant", "Click to speak with Nucleus Volt Assistant")
          )}
        </span>
        <span className={styles.acousticPromptHint}>
          {isLive
            ? t("components.AI.QuantumCopilot.text_hint_live", "Voice input active. Tap the orb anytime to stop.")
            : wakeListening
              ? t("components.AI.QuantumCopilot.text_hint_wake", "Hands-free is on: start with “Hey Nucleus”, then say what you need.")
              : t("components.AI.QuantumCopilot.text_hint_idle", "Microphone is idle. Click the orb or use the input bar to talk.")}
        </span>
        {isLive && (
          <div className={styles.soundwaveRibbon} aria-hidden="true">
            {SOUNDWAVE.map(([min, max, gain], i) => (
              <span
                key={i}
                className={`${styles.soundwaveBar} ${isSpeaking ? styles.soundwaveSpeaking : styles.soundwaveListening} ${own.soundwaveListeningDynHeight}`}
                style={{ '--ic-1': `${Math.max(min, Math.min(max, min + activeLevel * gain))}px` }}
              />
            ))}
          </div>
        )}
      </div>

      {!isPeek && (
        <div className={styles.dialogueStage}>
          <CopilotTimeline messages={timelineMessages} isThinking={isSubmittingText} onNavigate={onNavigate} onCitation={setSelectedCitation} endRef={dialogueEndRef} />
        </div>
      )}

      {!isPeek && (
        <div className={styles.directivesBar} role="group" aria-label={t("components.AI.QuantumCopilot.aria-label_suggestions", "Suggestions for this screen")}>
          {currentDirectives.map((directive, i) => (
            <button key={i} type="button" className={styles.directiveChip} onClick={() => void handleSendText(directive)}>
              <Sparkles size={12} aria-hidden="true" />
              {directive}
            </button>
          ))}
        </div>
      )}

      <DraftCard draft={draft} result={draftResult} onConfirm={confirmDraft} onCancel={cancelDraft} />

      <CopilotComposer
        value={inputVal}
        onChange={setInputVal}
        onSubmit={() => void handleSendText()}
        onToggleMic={() => void handleToggleMic()}
        isLive={isLive}
        isConnecting={isConnecting}
        isBusy={isSubmittingText}
        inputRef={inputRef}
      />
    </section>
    </>
  );
}

export default QuantumCopilot;
