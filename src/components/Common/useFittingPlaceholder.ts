"use client";

import { useLayoutEffect, useRef, useState } from "react";

let canvas: HTMLCanvasElement | null = null;

/** Width (px) of `text` in the input's own font. */
function textWidth(input: HTMLInputElement, text: string): number {
  canvas ??= document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return 0;
  const style = getComputedStyle(input);
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return context.measureText(text).width;
}

/**
 * Picks the full placeholder when it fits inside the input and the short one otherwise,
 * so a placeholder is never cut mid-word. Re-evaluated whenever the input is resized.
 */
export function useFittingPlaceholder(full: string, short: string) {
  const ref = useRef<HTMLInputElement>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const input = ref.current;
    if (!input) return undefined;
    const check = () => {
      const style = getComputedStyle(input);
      const room = input.clientWidth - (Number.parseFloat(style.paddingInlineStart) || 0) - (Number.parseFloat(style.paddingInlineEnd) || 0);
      setFits(textWidth(input, full) <= room);
    };
    check();
    const observer = new ResizeObserver(check);
    observer.observe(input);
    return () => observer.disconnect();
  }, [full]);
  return { ref, placeholder: fits ? full : short };
}
