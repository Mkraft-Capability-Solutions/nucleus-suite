"use client";

import { useCallback, useLayoutEffect, useState, type RefObject } from "react";
import { computeOverflow, OVERFLOW_TABS_MOBILE_QUERY } from "./overflow-calc";

export interface OverflowEntry {
  index: number;
  label: string;
  element: HTMLElement;
  /** Serialized markup of the tab's own leading icon (svg or img), so the menu shows the same icon. */
  iconMarkup: string;
}

const MORE_SELECTOR = "[data-overflow-more]";

function isSelected(element: HTMLElement): boolean {
  return ["aria-selected", "aria-current", "aria-pressed"].some((name) => {
    const value = element.getAttribute(name);
    return value !== null && value !== "false";
  }) || element.hasAttribute("data-active");
}

/** Direct children that are tabs: not the More trigger and not absolutely positioned decoration (indicators). */
function itemsOf(container: HTMLElement): HTMLElement[] {
  return Array.from(container.children).filter((node): node is HTMLElement =>
    node instanceof HTMLElement && !node.matches(MORE_SELECTOR) && getComputedStyle(node).position !== "absolute");
}

function iconOf(element: HTMLElement): string {
  const icon = element.querySelector("svg, img");
  if (!icon) return "";
  const clone = icon.cloneNode(true) as Element;
  clone.setAttribute("aria-hidden", "true");
  clone.removeAttribute("id");
  return clone.outerHTML;
}

function labelOf(element: HTMLElement): string {
  return (element.getAttribute("aria-label") || element.innerText || element.textContent || "").replace(/\s+/g, " ").trim();
}

/**
 * Folds the tabs of a single-row strip that do not fit into a "More" menu.
 * `moreRef` is the More trigger's wrapper, a direct child of the strip (a child's ref is attached before its parent's).
 * Recalculates on resize (ResizeObserver) and when tabs or selection change; phones keep every tab (chip scroller).
 */
export function useOverflowItems(moreRef: RefObject<HTMLElement | null>): OverflowEntry[] {
  const [hidden, setHidden] = useState<OverflowEntry[]>([]);

  const measure = useCallback(() => {
    const more = moreRef.current;
    const container = more?.parentElement;
    if (!more || !container) return;
    const items = itemsOf(container);
    items.forEach((item) => {
      item.style.removeProperty("display");
      // Tabs keep one line with an ellipsis; the tooltip carries the full label.
      if (!item.title || item.dataset.autoTitle !== undefined) { const label = labelOf(item); if (label) { item.title = label; item.dataset.autoTitle = ""; } }
    });
    more.style.removeProperty("display");
    const phone = window.matchMedia(OVERFLOW_TABS_MOBILE_QUERY).matches;
    const style = getComputedStyle(container);
    const gap = Number.parseFloat(style.columnGap) || 0;
    const available = container.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
    const widths = items.map((item) => item.getBoundingClientRect().width);
    const hiddenIndices = phone ? [] : computeOverflow({
      widths,
      gap,
      available,
      moreWidth: more.getBoundingClientRect().width,
      activeIndex: items.findIndex(isSelected),
    });
    const entries = hiddenIndices.map((index) => ({ index, label: labelOf(items[index]), element: items[index], iconMarkup: iconOf(items[index]) }));
    entries.forEach(({ element }) => { element.style.display = "none"; });
    if (entries.length === 0) more.style.display = "none";
    setHidden((previous) => (previous.length === entries.length && previous.every((entry, i) => entry.element === entries[i].element && entry.label === entries[i].label && entry.iconMarkup === entries[i].iconMarkup) ? previous : entries));
  }, [moreRef]);

  useLayoutEffect(() => {
    const container = moreRef.current?.parentElement;
    if (!container) return undefined;
    let frame = 0;
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    schedule();
    void document.fonts?.ready.then(schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(container);
    if (container.parentElement) resize.observe(container.parentElement);
    const mutation = new MutationObserver(schedule);
    mutation.observe(container, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["aria-selected", "aria-current", "aria-pressed", "data-active", "class"] });
    const media = window.matchMedia(OVERFLOW_TABS_MOBILE_QUERY);
    media.addEventListener("change", schedule);
    return () => { cancelAnimationFrame(frame); resize.disconnect(); mutation.disconnect(); media.removeEventListener("change", schedule); };
  }, [moreRef, measure]);

  return hidden;
}
