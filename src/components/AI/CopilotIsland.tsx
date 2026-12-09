"use client";

import React from "react";
import { Maximize2 } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { NucleusOrb, type OrbState } from "./NucleusOrb";
import styles from "./QuantumCopilot.module.css";

interface Props {
  orbState: OrbState;
  level: number;
  /** One line of what is being heard or said right now. */
  caption: string;
  onExpand: () => void;
}

/**
 * "Dynamic Island": while a voice session runs with the canvas closed, a pill at the top centre of the workspace
 * shows the orb and a live caption. Activating it expands back into the canvas.
 */
export function CopilotIsland({ orbState, level, caption, onExpand }: Props) {
  const { t } = useTranslation();
  return (
    <div className={styles.island} role="complementary" aria-label={t("components.AI.QuantumCopilot.aria-label_live_voice", "Nucleus Volt Assistant voice session")}>
      <button
        type="button"
        className={styles.islandButton}
        onClick={onExpand}
        aria-label={t("components.AI.QuantumCopilot.aria-label_open_canvas", "Open the Nucleus Volt Assistant conversation")}
      >
        <NucleusOrb size={28} level={level} state={orbState} />
        <span className={styles.islandCaption} aria-live="polite" aria-atomic="true">{caption}</span>
        <Maximize2 size={14} aria-hidden="true" className={styles.islandExpandIcon} />
      </button>
    </div>
  );
}
