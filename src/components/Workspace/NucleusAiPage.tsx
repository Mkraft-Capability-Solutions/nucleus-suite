"use client";


import { useTranslation } from '@/context/I18nContext';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Mic,
  MicOff,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { useNucleusSession } from "@/context/NucleusSessionProvider";
import { NucleusOrb } from "./NucleusOrb";
import styles from './NucleusAiPage.module.css';
import { FilledField } from '@/components/Common/FilledField';

/**
 * Nucleus AI — the spoken workspace assistant, full cockpit view.
 * Ported from helper/src/components/hrms/nucleus-ai-page.tsx
 *
 * Three things are on screen at once on purpose:
 * 1. The transcript shows what was said.
 * 2. The trace shows which tool produced each figure, so numbers are traceable.
 * 3. A drafted action appears as a card with every field visible and a confirm button.
 *
 * The session itself lives in NucleusSessionProvider, above the router,
 * so it survives module navigation.
 */

type SourceLike = { value: unknown; available: boolean; message?: string; origin?: string };

function isSourceLike(value: unknown): value is SourceLike {
  return typeof value === "object" && value !== null && "available" in value && "value" in value;
}

function humanKey(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (character) => character.toUpperCase());
}

export function StatusPill({
  children,
  tone = "neutral",
  dot = false,
}: {
  children: React.ReactNode;
  tone?: "success" | "warning" | "danger" | "info" | "violet" | "neutral";
  dot?: boolean;
}) {
    const { t } = useTranslation();
  const toneClass = styles[`pill_${tone}`] ?? styles.pill_neutral;

  return (
    <span
      className={`${styles.pill} ${toneClass}`}
    >
      {dot && (
        <span className={styles.dynWidthHeight}
        />
      )}
      <span>{children}</span>
    </span>
  );
}

export function Surface({
  children,
  style,
  className = "",
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
  className?: string;
}) {
    const { t } = useTranslation();
  return (
    <div
      className={`${styles.surface} ${className}`}
      style={style}
    >
      {children}
    </div>
  );
}

/** Renders a figure with its provenance, or the reason the platform has no figure. */
function FigureCard({ label, entry }: { label: string; entry: SourceLike }) {
  const { t } = useTranslation();
  const scalar = typeof entry.value === "number" || typeof entry.value === "string";
  if (!entry.available || entry.value === null) {
    return (
      <div className={styles.dynBorderRadiusBorder}
      >
        <p className={styles.dynMarginFontSize}>
          {label}
        </p>
        <p className={styles.dynMarginFontSize2}>
          
          {t("components.Workspace.NucleusAiPage.text_not_recorded", "Not recorded")}
        </p>
        {entry.message && (
          <p className={styles.dynMarginFontSize3}>
            {entry.message}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className={styles.dynBorderRadiusBorder2}
    >
      <p className={styles.dynMarginFontSize}>
        {label}
      </p>
      <p className={styles.dynMarginFontSize4}>
        {scalar ? String(entry.value) : Array.isArray(entry.value) ? `${entry.value.length} row(s)` : "Recorded"}
      </p>
      {entry.origin && (
        <p className={styles.dynMarginFontSize3}>
          {entry.origin}
        </p>
      )}
    </div>
  );
}

export function NucleusAiPage() {
    const { t } = useTranslation();
  const {
    status,
    listening,
    notice,
    turns,
    trace,
    draft,
    draftResult,
    analysis,
    screens,
    session,
    connect,
    disconnect,
    sendText,
    confirmDraft,
    cancelDraft,
    getLevels,
  } = useNucleusSession();

  const [typed, setTyped] = useState("");
  const scroller = useRef<HTMLDivElement | null>(null);
  const stickToBottom = useRef(true);

  // Follow the newest turn, but stop following the moment the person scrolls up
  useEffect(() => {
    const element = scroller.current;
    if (!element || !stickToBottom.current) return;
    element.scrollTop = element.scrollHeight;
  }, [turns, draft]);

  const onScroll = useCallback(() => {
    const element = scroller.current;
    if (!element) return;
    const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
    stickToBottom.current = distanceFromBottom < 48;
  }, []);

  const sendTyped = useCallback(() => {
    if (!typed.trim()) return;
    stickToBottom.current = true;
    sendText(typed);
    setTyped("");
  }, [sendText, typed]);

  const figures = useMemo(
    () => (analysis ? Object.entries(analysis.result).filter(([, value]) => isSourceLike(value)) : []),
    [analysis],
  );

  return (
    <div className={styles.dynDisplayFlexDirection}
    >
      {/* Top Header */}
      <div className={styles.dynDisplayAlignItems}>
        <div className={styles.dynDisplayAlignItems2}>
          <div className={styles.dynWidthHeight2}
          >
            <Sparkles size={20} />
          </div>
          <div>
            <h1 className={styles.dynMarginFontSize5}>
              
              {t("components.Workspace.NucleusAiPage.text_nucleus_ai", "Nucleus AI")}
            </h1>
            <p className={styles.dynMarginFontSize6}>
              {session
                ? `${session.model} · ${session.actions.length} action(s) available to you`
                : "Ask for an analysis and hear it back with its source. Nothing is written until you confirm it."}
            </p>
          </div>
        </div>

        <StatusPill tone={listening ? "success" : status === "error" ? "danger" : "neutral"} dot>
          {listening ? "Listening" : status === "connecting" ? "Connecting" : status === "error" ? "Error" : "Idle"}
        </StatusPill>
      </div>

      {/* Main Grid: Transcript / Draft vs Sidebar Trace */}
      <div className={styles.dynDisplayGridTemplateColumns}
      >
        {/* Left Column: Transcript & Interaction */}
        <Surface className={styles.dynDisplayFlexDirection2}
        >
          {notice && (
            <p
              role="status" className={styles.dynMarginFlexShrink}
            >
              {notice}
            </p>
          )}

          {session && !session.transcriptRecorded && (
            <p className={styles.dynMarginFlexShrink2}
            >
              
              {t("components.Workspace.NucleusAiPage.text_this_conversation_is_not_being_written_t", "This conversation is not being written to an AI run, because your role cannot open one. Nothing said here will be kept.")}
            </p>
          )}

          {/* Transcript scroller */}
          <div
            ref={scroller}
            onScroll={onScroll}
            aria-live="polite"
            aria-label={t("components.Workspace.NucleusAiPage.aria-label_conversation_transcript", "Conversation transcript")} className={styles.dynFlexMinHeight}
          >
            {turns.length === 0 && (
              <div className={styles.dynMarginTextAlign}>
                <Mic className={styles.dynMarginColor} />
                <h3 className={styles.dynMarginFontSize7}>
                  {listening ? "Go ahead, ask." : "Tap the sphere to talk"}
                </h3>
                <p className={styles.dynMarginMaxWidth}>
                  {listening
                    ? "Try: give me the six month workforce analysis, or apply leave for me next week."
                    : "Nucleus AI reads only what your role may read, and writes nothing until you confirm it."}
                </p>
              </div>
            )}

            {turns.map((turn, index) => (
              <div
                key={`${turn.role}-${index}`}
                className={`${styles.turn} ${turn.role === "user" ? styles.turnUser : styles.turnBot}`}
              >
                <span className={styles.dynFontSizeFontWeight}
                >
                  {turn.role === "user" ? "You" : "Nucleus"}
                </span>
                <p
                  className={`${styles.bubble} ${turn.role === "user" ? styles.bubbleUser : styles.bubbleBot}`}
                >
                  {turn.text}
                </p>
              </div>
            ))}
          </div>

          {/* Action Draft Card */}
          {draft && (
            <div className={styles.dynFlexShrinkBorderTop}
            >
              <div className={styles.dynDisplayJustifyContent}>
                <div>
                  <p className={styles.dynMarginFontSize8}>
                    
                    {t("components.Workspace.NucleusAiPage.text_confirm_before_this_is_written", "Confirm before this is written")}
                  </p>
                  <p className={styles.dynMarginFontSize6}>
                    {draft.action.summary}
                  </p>
                </div>
                <StatusPill tone="violet">{t("components.Workspace.NucleusAiPage.text_draft", "Draft")}</StatusPill>
              </div>

              <dl className={styles.dynMarginDisplay}>
                {draft.fields.map((field) => (
                  <div
                    key={field.name} className={styles.dynDisplayJustifyContent2}
                  >
                    <dt className={styles.dynFontSizeFontWeight2}>
                      {field.label}
                      {field.origin === "default" && (
                        <span className={styles.dynMarginLeftFontWeight}>
                          
                          {t("components.Workspace.NucleusAiPage.text_not_supplied_form_default", "(not supplied — form default)")}
                        </span>
                      )}
                    </dt>
                    <dd className={styles.dynMarginFontFamily}>
                      {typeof field.value === "object" ? JSON.stringify(field.value) : String(field.value)}
                    </dd>
                  </div>
                ))}
              </dl>

              <div className={styles.dynMarginTopDisplay}>
                <button data-intent="success"
                  type="button"
                  onClick={() => void confirmDraft()} className={styles.dynDisplayAlignItems3}
                >
                  <Check size={16} />  {t("components.Workspace.NucleusAiPage.text_confirm_and_submit", "Confirm and submit")}
                </button>
                <button
                  type="button"
                  onClick={cancelDraft} className={styles.dynDisplayAlignItems4}
                >
                  <X size={16} />  {t("components.Workspace.NucleusAiPage.text_cancel", "Cancel")}
                </button>
                {listening && (
                  <p className={styles.dynMarginFontSize9}>
                    
                    {t("components.Workspace.NucleusAiPage.text_or_say", "Or say")} <span className={styles.dynFontWeightColor}>{t("components.Workspace.NucleusAiPage.text_confirm", "“confirm”")}</span>  {t("components.Workspace.NucleusAiPage.text_on_its_own_so_it_cannot_be_mistaken_for_", "— on its own, so it cannot be mistaken for part of a sentence.")}
                  </p>
                )}
              </div>
            </div>
          )}

          {draftResult && (
            <p
              role="status" className={styles.dynMarginFlexShrink3}
            >
              {draftResult}
            </p>
          )}

          {/* Bottom input bar & voice sphere */}
          <div className={styles.dynFlexShrinkBorderTop2}
          >
            <div className={styles.dynDisplayAlignItems5}>
              <button
                type="button"
                onClick={() => void (listening ? disconnect() : connect())}
                disabled={status === "connecting"}
                aria-label={listening ? "End voice session" : "Start voice session"} className={styles.dynPositionWidth}
              >
                <NucleusOrb
                  getLevels={getLevels}
                  active={listening}
                  size={56}
                  label={listening ? t("components.Workspace.NucleusAiPage.text_sphere_listening", "Nucleus AI is listening") : t("components.Workspace.NucleusAiPage.text_sphere_idle", "Nucleus AI is idle")}
                />
              </button>

              <div className={styles.dynFlexMinWidth}>
                <p className={styles.dynMarginFontSize9}>
                  {status === "connecting"
                    ? t("components.Workspace.NucleusAiPage.text_status_opening_session", "Opening a session…")
                    : listening
                    ? t("components.Workspace.NucleusAiPage.text_status_listening", "Listening. Speak, or type below.")
                    : t("components.Workspace.NucleusAiPage.text_status_tap_sphere", "Tap the sphere to start talking.")}
                </p>
                <div className={styles.dynDisplayAlignItems6}>
                  <FilledField
                    id="nucleus-ai-typed"
                    compact
                    className={styles.typedField}
                    label={t("components.Workspace.NucleusAiPage.aria-label_message_nucleus_ai_by_typing", "Message Nucleus AI by typing")}
                    value={typed}
                    onChange={(event) => setTyped(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        sendTyped();
                      }
                    }}
                    hint={listening ? t("components.Workspace.NucleusAiPage.text_type_instead", "Or type instead of speaking…") : t("components.Workspace.NucleusAiPage.text_start_session_to_type", "Start a session to type or speak")}
                    disabled={!listening}
                  />
                  <button
                    type="button"
                    aria-label={t("components.Workspace.NucleusAiPage.aria-label_send_typed_message", "Send typed message")}
                    onClick={sendTyped}
                    disabled={!listening || !typed.trim()}
                    className={styles.sendBtn}
                  >
                    <Send size={16} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </Surface>

        {/* Right Column: Opened Screens, Latest Analysis, Tool Trace */}
        <div className={styles.dynDisplayFlexDirection3}>
          {screens.length > 0 && (
            <Surface>
              <p className={styles.dynMarginFontSize10}>
                
                {t("components.Workspace.NucleusAiPage.text_screens_the_assistant_opened", "Screens the assistant opened")}
              </p>
              <p className={styles.dynMarginFontSize11}>
                
                {t("components.Workspace.NucleusAiPage.text_opening_one_navigates_the_workspace_behi", "Opening one navigates the workspace behind this conversation. The session stays live, so you can keep talking.")}
              </p>
              <ul className={styles.dynMarginPadding}>
                {screens.map((screen) => (
                  <li key={screen.moduleId}>
                    <Link
                      href={screen.href} className={styles.dynDisplayAlignItems7}
                    >
                      <span className={styles.dynOverflowTextOverflow}>{screen.label}</span>
                      <ArrowUpRight size={14} className={styles.dynColorFlexShrink} />
                    </Link>
                  </li>
                ))}
              </ul>
            </Surface>
          )}

          <Surface>
            <p className={styles.dynMarginFontSize10}>
              
              {t("components.Workspace.NucleusAiPage.text_latest_analysis", "Latest analysis")}
            </p>
            {!analysis && (
              <p className={styles.dynMarginFontSize12}>
                
                {t("components.Workspace.NucleusAiPage.text_figures_appear_here_as_they_are_read_eac", "Figures appear here as they are read, each labelled with the record it came from.")}
              </p>
            )}
            {analysis && (
              <>
                <p className={styles.dynMarginFontFamily2}>
                  {analysis.tool}
                </p>
                <div className={styles.dynDisplayGap}>
                  {figures.map(([key, value]) => (
                    <FigureCard key={key} label={humanKey(key)} entry={value as SourceLike} />
                  ))}
                </div>
              </>
            )}
          </Surface>

          <Surface>
            <p className={styles.dynMarginFontSize10}>
              
              {t("components.Workspace.NucleusAiPage.text_tool_trace", "Tool trace")}
            </p>
            <p className={styles.dynMarginFontSize11}>
              
              {t("components.Workspace.NucleusAiPage.text_every_tool_the_assistant_called_in_order", "Every tool the assistant called, in order. A figure with no entry here was not measured.")}
            </p>
            <ul className={styles.dynMarginPadding2}>
              {trace.length === 0 && (
                <li className={styles.dynFontSizeColor}>{t("components.Workspace.NucleusAiPage.text_nothing_called_yet", "Nothing called yet.")}</li>
              )}
              {trace.map((entry) => (
                <li
                  key={`${entry.tool}-${entry.at}`} className={styles.dynDisplayAlignItems8}
                >
                  <span className={styles.dynFontFamilyFontSize}>
                    {entry.tool}
                  </span>
                  <StatusPill tone={entry.outcome === "error" ? "danger" : entry.outcome === "draft" ? "violet" : entry.outcome === "needs_more_info" ? "warning" : "success"}>
                    {entry.outcome === "needs_more_info" ? "asked" : entry.outcome}
                  </StatusPill>
                </li>
              ))}
            </ul>
          </Surface>

          <Surface className={styles.dynBorder}>
            <div className={styles.dynDisplayAlignItems9}>
              <AlertTriangle size={16} className={styles.dynColorFlexShrink2} />
              <p className={styles.dynMarginFontSize13}>
                
                {t("components.Workspace.NucleusAiPage.text_nucleus_ai_reads_only_what_your_role_may", "Nucleus AI reads only what your role may read and writes nothing on its own. A drafted action is submitted by you,\n                through the same checks and audit trail as the form it stands in for.")}
              </p>
            </div>
          </Surface>
        </div>
      </div>
    </div>
  );
}
