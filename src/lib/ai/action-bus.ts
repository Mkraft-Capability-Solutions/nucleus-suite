/**
 * The assistant's global action bus (client only). One action type today:
 *
 *   NAVIGATE_AND_FILL { screen, values, action? }
 *     The workspace opens `screen` (the nucleus:navigate_tab listener in AppWorkspace); the screen that
 *     owns it opens its create form with `values` pre-filled. The person reviews and submits; nothing
 *     is ever submitted by the bus.
 *
 * A screen may mount after the event fires (navigation is asynchronous), so the last action is also
 * held for a short time and claimed once by the screen it targets. Values are plain scalars only.
 */
export const ASSISTANT_ACTION_EVENT = "nucleus:assistant_action";
const HOLD_MS = 30_000;

export type NavigateAndFill = { type: "NAVIGATE_AND_FILL"; screen: string; values: Record<string, unknown>; action?: string };

let pending: (NavigateAndFill & { at: number }) | null = null;

const scalars = (values: Record<string, unknown>): Record<string, string | number | boolean> =>
  Object.fromEntries(Object.entries(values).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v))) as Record<string, string | number | boolean>;

/** Publish an action: navigate, then let the owning screen claim the values. */
export function publishNavigateAndFill(screen: string, values: Record<string, unknown>, action?: string): NavigateAndFill {
  const detail: NavigateAndFill = { type: "NAVIGATE_AND_FILL", screen, values: scalars(values), ...(action ? { action } : {}) };
  pending = { ...detail, at: Date.now() };
  window.dispatchEvent(new CustomEvent("nucleus:navigate_tab", { detail: screen }));
  window.dispatchEvent(new CustomEvent(ASSISTANT_ACTION_EVENT, { detail }));
  return detail;
}

/** Claim the held values for `screen` exactly once (null when none, expired, or meant for another screen). */
export function claimNavigateAndFill(screen: string): Record<string, unknown> | null {
  if (!pending || pending.screen !== screen || Date.now() - pending.at > HOLD_MS) return null;
  const { values } = pending;
  pending = null;
  return values;
}

/** Map assistant values onto a form's fields by key, or by a case-insensitive label match. */
export function valuesForFields(fields: ReadonlyArray<{ key: string; label?: string }>, values: Record<string, unknown>): Record<string, unknown> {
  const byKey = new Map(Object.entries(values).map(([k, v]) => [k.toLowerCase().replace(/[\s_-]/g, ""), v]));
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const hit = byKey.get(field.key.toLowerCase().replace(/[\s_-]/g, "")) ?? (field.label ? byKey.get(field.label.toLowerCase().replace(/[\s_-]/g, "")) : undefined);
    if (hit !== undefined) out[field.key] = hit;
  }
  return out;
}
