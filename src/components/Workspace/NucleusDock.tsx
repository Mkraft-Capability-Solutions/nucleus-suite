"use client";


import { useTranslation } from '@/context/I18nContext';
import React, { useEffect, useRef, useState } from 'react';
import { useNucleusSession } from '@/context/NucleusSessionProvider';
import { NucleusOrb } from './NucleusOrb';
import Check from '@mui/icons-material/Check';
import Close from '@mui/icons-material/Close';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ExpandLess from '@mui/icons-material/ExpandLess';
import MicOff from '@mui/icons-material/MicOff';
import OpenInNew from '@mui/icons-material/OpenInNew';
import styles from './NucleusDock.module.css';
import iconSize from "@/styles/icon-size.module.css";

/**
 * NucleusDock — Persistent floating voice assistant dock.
 * Ported from helper/src/components/hrms/nucleus-dock.tsx
 *
 * Stays in the bottom-right corner across all workspace pages during an active voice session,
 * allowing continuous conversation, navigation, and live action draft confirmations.
 */
export function NucleusDock({ onOpenVoiceModal }: { onOpenVoiceModal?: () => void }) {
  const { t } = useTranslation();
  const { status, listening, turns, draft, draftResult, confirmDraft, cancelDraft, disconnect, getLevels } = useNucleusSession();
  const [collapsed, setCollapsed] = useState(false);
  // Automatically expand when a new action draft arrives that needs confirmation (adjusted during render).
  const draftKey = draft ? draft.action.name : null;
  const [seenDraftKey, setSeenDraftKey] = useState<string | null>(draftKey);
  if (draftKey !== seenDraftKey) {
    setSeenDraftKey(draftKey);
    if (draftKey) setCollapsed(false);
  }

  if (status !== 'live' && status !== 'connecting') return null;

  const lastAssistant = [...turns].reverse().find((t) => t.role === 'assistant');
  const lastUser = [...turns].reverse().find((t) => t.role === 'user');

  return (
    <aside
      aria-label={t("components.Workspace.NucleusDock.aria-label_nucleus_ai_active_voice_session", "Nucleus AI active voice session")} className={styles.dynPositionBottom}
    >
      {/* Header bar */}
      <div
        className={`${styles.dockHeader} ${collapsed ? styles.dockHeaderCollapsed : ''}`}
      >
        <div className={styles.dynWidthHeight}>
          <NucleusOrb
            getLevels={getLevels}
            active={listening}
            size={38}
            label={listening ? 'Nucleus AI is listening' : 'Nucleus AI is connecting'}
          />
        </div>

        <div className={styles.dynFlexMinWidth}>
          <p className={styles.dynMarginFontSize}>
            
            {t("components.Workspace.NucleusDock.text_nucleus_talk", "Nucleus Talk")}
          </p>
          <p className={styles.dynMarginFontSize2}>
            {status === 'connecting' ? 'Opening session…' : draft ? 'Awaiting confirmation' : 'Listening…'}
          </p>
        </div>

        {/* Status pill */}
        <span
          className={`${styles.statusPill} ${draft ? styles.statusDraft : listening ? styles.statusLive : styles.statusIdle}`}
        >
          {draft ? 'Draft' : listening ? 'Live' : '…'}
        </span>

        {/* Collapse toggle */}
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? 'Expand voice dock' : 'Collapse voice dock'} className={styles.dynBackgroundBorder}
        >
          {collapsed ? <ExpandLess className={iconSize.s18} /> : <ExpandMore className={iconSize.s18} />}
        </button>
      </div>

      {/* Expanded body */}
      {!collapsed && (
        <>
          {/* Conversation snippet */}
          <div className={styles.dynMaxHeightOverflowY}
          >
            {lastUser && (
              <div className={styles.dynAlignSelfTextAlign}>
                <span className={styles.dynFontSizeFontWeight}>{t("components.Workspace.NucleusDock.text_you", "You")}</span>
                <p className={styles.dynMarginFontSize3}>
                  {lastUser.text}
                </p>
              </div>
            )}
            {lastAssistant && (
              <div className={styles.dynAlignSelfTextAlign2}>
                <span className={styles.dynFontSizeFontWeight}>{t("components.Workspace.NucleusDock.text_nucleus", "Nucleus")}</span>
                <p className={styles.dynMarginFontSize4}>
                  {lastAssistant.text}
                </p>
              </div>
            )}
            {!lastUser && !lastAssistant && (
              <p className={styles.dynMarginTextAlign}>
                
                {t("components.Workspace.NucleusDock.text_listening_say_a_command_or_ask_a_questio", "Listening… Say a command or ask a question.")}
              </p>
            )}
          </div>

          {/* Action Draft card */}
          {draft && (
            <div className={styles.dynBorderTopBackground}
            >
              <p className={styles.dynMarginFontSize5}>
                
                {t("components.Workspace.NucleusDock.text_confirm_before_this_is_written", "Confirm before this is written")}
              </p>
              <p className={styles.dynMarginFontSize6}>
                {draft.action.summary}
              </p>
              <div className={styles.dynDisplayGap}>
                {draft.fields.map((field) => (
                  <div key={field.name} className={styles.dynDisplayJustifyContent}>
                    <span className={styles.dynFontWeightColor}>
                      {field.label}:
                      {field.origin === 'default' && <span className={styles.dynFontWeightMarginLeft}>{t("components.Workspace.NucleusDock.text_not_supplied_form_default", "(not supplied — form default)")}</span>}
                    </span>
                    <span className={styles.dynFontWeightColor2}>
                      {typeof field.value === 'object' ? JSON.stringify(field.value) : String(field.value)}
                    </span>
                  </div>
                ))}
              </div>
              <div className={styles.dynDisplayGap2}>
                <button data-intent="success"
                  type="button"
                  onClick={() => void confirmDraft()} className={styles.dynFlexDisplay}
                >
                  <Check className={iconSize.s14} />  {t("components.Workspace.NucleusDock.text_confirm", "Confirm")}
                </button>
                <button
                  type="button"
                  onClick={cancelDraft} className={styles.dynDisplayAlignItems}
                >
                  <Close className={iconSize.s14} />  {t("components.Workspace.NucleusDock.text_cancel", "Cancel")}
                </button>
              </div>
            </div>
          )}

          {draftResult && (
            <div className={styles.dynPaddingFontSize}>
              {draftResult}
            </div>
          )}

          {/* Footer actions */}
          <div className={styles.dynDisplayAlignItems2}
          >
            {onOpenVoiceModal && (
              <button
                type="button"
                onClick={onOpenVoiceModal} className={styles.dynBackgroundBorder2}
              >
                <OpenInNew className={iconSize.s13} />  {t("components.Workspace.NucleusDock.text_expand_assistant", "Expand Assistant")}
              </button>
            )}
            <button
              type="button"
              onClick={() => void disconnect()} className={styles.dynBackgroundBorder3}
            >
              <MicOff className={iconSize.s13} />  {t("components.Workspace.NucleusDock.text_end_session", "End Session")}
            </button>
          </div>
        </>
      )}
    </aside>
  );
}
