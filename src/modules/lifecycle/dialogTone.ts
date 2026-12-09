import type { DialogTone } from "@/components/ui/dialog-kit";
import type { Tone } from "@/design/redesign/ui";

/** The redesign badge tone of a lifecycle state, as the dialog kit's tone (popups render with the kit). */
const TONE: Record<Tone, DialogTone> = { success: "ok", warning: "warn", danger: "danger", info: "info", neutral: "neutral", accent: "signal" };

export function dialogTone(tone: Tone): DialogTone {
  return TONE[tone];
}

/** Share of a checklist that is done, 0–1 (0 when it has no steps). */
export function share(done: number, total: number): number {
  return total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
}
