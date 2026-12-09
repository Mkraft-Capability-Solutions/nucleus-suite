"use client";

import React from "react";
import { ShieldCheck, Sparkles, Volume2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { NucleusDataBlock as DataBlock } from "./NucleusDataBlock";
import styles from "./QuantumCopilot.module.css";

export interface CitationDetail {
  title: string;
  section?: string;
  text?: string;
}

export interface ChatDataBlock {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
}

export interface MessageTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  sources?: string[];
  isVoice?: boolean;
  data?: ChatDataBlock[];
  opened?: string;
}

interface Props {
  messages: MessageTurn[];
  isThinking: boolean;
  onNavigate?: (tab: string, domain?: string, sub?: string) => void;
  onCitation: (citation: CitationDetail) => void;
  endRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * The conversation as a timeline: each prompt is a compact chip on the rail, each answer a card that carries its
 * data tables, citations and "opened in workspace" link inline.
 */
export function CopilotTimeline({ messages, isThinking, onNavigate, onCitation, endRef }: Props) {
  const { t } = useTranslation();
  const assistantName = t("components.AI.QuantumCopilot.text_nucleus_assistant", "Nucleus Volt Assistant");
  return (
    <ol className={styles.timeline} aria-label={t("components.AI.QuantumCopilot.aria-label_conversation", "Conversation")}>
      {messages.map((msg) => (
        <li key={msg.id} className={`${styles.timelineItem} ${msg.role === "user" ? styles.timelineUser : styles.timelineAssistant}`}>
          <span className={styles.timelineNode} aria-hidden="true" />
          {msg.role === "user" ? (
            <div className={styles.promptChip}>
              <span className={styles.visuallyHidden}>{t("components.AI.QuantumCopilot.text_you", "You")}: </span>
              {msg.isVoice && <Volume2 size={13} aria-label={t("components.AI.QuantumCopilot.text_voice", "Voice")} />}
              <span className={styles.promptText}>{msg.text}</span>
            </div>
          ) : (
            <article className={styles.answerCard} aria-label={assistantName}>
              <header className={styles.answerHeader}>
                <Sparkles size={13} aria-hidden="true" />
                <span>{assistantName}</span>
                {msg.isVoice && (
                  <span className={styles.voiceTag}>
                    <Volume2 size={11} aria-hidden="true" />
                    {t("components.AI.QuantumCopilot.text_voice", "Voice")}
                  </span>
                )}
              </header>
              <p className={styles.answerText}>{msg.text}</p>

              {msg.sources && msg.sources.length > 0 && (
                <div className={styles.citationGroup}>
                  {msg.sources.map((src, i) => (
                    <button
                      key={i}
                      type="button"
                      className={styles.citationPill}
                      onClick={() =>
                        onCitation({
                          title: src,
                          section: "Company Governance Invariant",
                          text: `Clause referenced from authoritative policy register: ${src}. Policy rules strictly guard operational and legal consistency.`,
                        })
                      }
                      title={t("components.AI.QuantumCopilot.title_verified_corporate_policy_clause", "Verified Corporate Policy Clause")}
                    >
                      <ShieldCheck size={12} aria-hidden="true" />
                      {src}
                    </button>
                  ))}
                </div>
              )}

              {msg.opened && (
                <span className={styles.openedChip}>{t("components.AI.QuantumCopilot.text_opened_in_workspace", "Open in workspace")}: {msg.opened}</span>
              )}
              {msg.data?.map((block, i) => <DataBlock key={`${msg.id}-${i}`} block={block} onNavigate={onNavigate} />)}
            </article>
          )}
        </li>
      ))}

      {isThinking && (
        <li className={`${styles.timelineItem} ${styles.timelineAssistant}`} aria-busy="true">
          <span className={`${styles.timelineNode} ${styles.timelineNodeBusy}`} aria-hidden="true" />
          <article className={`${styles.answerCard} ${styles.answerThinking}`} aria-label={assistantName}>
            <Sparkles size={16} className={styles.thinkingIcon} aria-hidden="true" />
            <span>{t("components.AI.QuantumCopilot.text_synthesizing_verified_policy_and_telemet", "Synthesizing verified policy and telemetry answer…")}</span>
          </article>
        </li>
      )}
      <li className={styles.timelineEnd} aria-hidden="true"><div ref={endRef} /></li>
    </ol>
  );
}
