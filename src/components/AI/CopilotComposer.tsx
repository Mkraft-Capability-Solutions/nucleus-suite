"use client";

import React, { FormEvent } from "react";
import { Mic, Send } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import styles from "./QuantumCopilot.module.css";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onToggleMic: () => void;
  isLive: boolean;
  isConnecting: boolean;
  isBusy: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
}

/** The input bar: text prompt, microphone toggle and send. */
export function CopilotComposer({ value, onChange, onSubmit, onToggleMic, isLive, isConnecting, isBusy, inputRef }: Props) {
  const { t } = useTranslation();
  const micActive = isLive || isConnecting;
  return (
    <div className={styles.omnibarFooter}>
      <form
        className={styles.omnibarForm}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <input
          ref={inputRef}
          type="text"
          className={styles.omnibarInput}
          aria-label={t("components.AI.QuantumCopilot.aria-label_prompt", "Ask Nucleus Volt Assistant")}
          placeholder={
            isLive
              ? t("components.AI.QuantumCopilot.placeholder_live", "Live audio active… Speak freely or type a policy inquiry…")
              : t("components.AI.QuantumCopilot.placeholder_idle", "Type a policy inquiry or click the mic to talk…")
          }
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className={`${styles.micActionButton} ${micActive ? styles.micActionButtonActive : ""}`}
          onClick={onToggleMic}
          title={isLive ? t("components.AI.QuantumCopilot.title_click_stop", "Click to Stop Listening") : t("components.AI.QuantumCopilot.title_click_start", "Click to Start Speaking")}
          aria-label={isLive ? t("components.AI.QuantumCopilot.aria_stop_listening", "Stop Listening") : t("components.AI.QuantumCopilot.aria_start_speaking", "Start Speaking")}
          aria-pressed={micActive}
        >
          <Mic size={18} className={micActive ? styles.micIconActive : undefined} aria-hidden="true" />
        </button>
        <button
          type="submit"
          className={styles.sendActionButton}
          disabled={!value.trim() || isBusy}
          title={t("components.AI.QuantumCopilot.title_send_inquiry", "Send Inquiry")}
          aria-label={t("components.AI.QuantumCopilot.aria-label_send", "Send")}
        >
          <Send size={15} aria-hidden="true" />
        </button>
      </form>
    </div>
  );
}
