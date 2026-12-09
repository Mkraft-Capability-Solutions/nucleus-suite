"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type WheelEvent } from "react";
import { moveRect, nudgeFor, orientedSize, pinchDistance, resizeRect, zoomOf, zoomRect, type CropRect, type Handle, type Size } from "./crop-math";
import { cssFilter, type Adjustments } from "./filters";
import { naturalSize, renderPreview, type Transform } from "./render";
import styles from "./PhotoEditor.module.css";
import own from './CropStage.module.css';

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** Wheel delta (px) that doubles or halves the zoom. */
const WHEEL_DOUBLING = 600;

type Drag = { mode: "move" | Handle; startX: number; startY: number; rect: CropRect } | null;
type Pinch = { distance: number; zoom: number } | null;

/** The live preview with a draggable, resizable crop box (mouse, touch, pen and keyboard). */
export default function CropStage({ image, transform, crop, ratio, round, adjustments, onCrop, label, hint }: {
  image: HTMLImageElement; transform: Transform; crop: CropRect; ratio: number | null; round: boolean; adjustments: Adjustments;
  onCrop: (next: CropRect) => void; label: string; hint: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [display, setDisplay] = useState<Size>({ width: 0, height: 0 });
  const drag = useRef<Drag>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<Pinch>(null);
  const frame = orientedSize(naturalSize(image), transform.turns);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setDisplay({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (canvas.current && display.width > 0) renderPreview(canvas.current, image, transform, display);
  }, [image, transform, display]);

  const fraction = (dx: number, dy: number) => ({ dx: display.width ? dx / display.width : 0, dy: display.height ? dy / display.height : 0 });

  function start(event: ReactPointerEvent, mode: "move" | Handle) {
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { distance: pinchDistance(a, b), zoom: zoomOf(crop, ratio, frame) };
      drag.current = null;
      return;
    }
    drag.current = { mode, startX: event.clientX, startY: event.clientY, rect: crop };
  }

  function move(event: ReactPointerEvent) {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const distance = pinchDistance(a, b);
      if (pinch.current.distance > 0) onCrop(zoomRect(crop, pinch.current.zoom * (distance / pinch.current.distance), ratio, frame));
      return;
    }
    const current = drag.current;
    if (!current) return;
    const { dx, dy } = fraction(event.clientX - current.startX, event.clientY - current.startY);
    onCrop(current.mode === "move" ? moveRect(current.rect, dx, dy) : resizeRect(current.rect, current.mode, dx, dy, ratio, frame));
  }

  function end(event: ReactPointerEvent) {
    pointers.current.delete(event.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 0) drag.current = null;
  }

  function key(event: KeyboardEvent) {
    const delta = nudgeFor(event.key, event.shiftKey);
    if (!delta) return;
    event.preventDefault();
    if (event.altKey) onCrop(resizeRect(crop, "se", delta.dx, delta.dy, ratio, frame));
    else onCrop(moveRect(crop, delta.dx, delta.dy));
  }

  function wheel(event: WheelEvent) {
    if (!event.deltaY) return;
    onCrop(zoomRect(crop, zoomOf(crop, ratio, frame) * Math.pow(2, -event.deltaY / WHEEL_DOUBLING), ratio, frame));
  }

  const frameStyle = { "--pe-frame-ratio": frame.width / frame.height } as CSSProperties;
  const boxStyle: CSSProperties = { "--ic-1": `${crop.x * 100}%`, "--ic-2": `${crop.y * 100}%`, "--ic-3": `${crop.w * 100}%`, "--ic-4": `${crop.h * 100}%` };

  return (
    <div className={styles.stageWrap}>
      <div ref={stage} dir="ltr" className={styles.stage} style={frameStyle} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onWheel={wheel}>
        <canvas ref={canvas} className={`${styles.canvas ?? ''} ${own.canvasDynFilter}`} style={{ '--ic-1': cssFilter(adjustments) }} aria-hidden="true" />
        <div
          className={`${styles.crop} ${round ? styles.cropRound : ""} ${own.box}`} style={boxStyle} tabIndex={0} role="group"
          aria-label={label} aria-describedby="photo-editor-crop-hint" onKeyDown={key} onPointerDown={(event) => start(event, "move")}
        >
          <span className={styles.grid} aria-hidden="true" />
          {HANDLES.map((handle) => (
            <span key={handle} className={`${styles.handle} ${styles[`handle_${handle}`]}`} aria-hidden="true" onPointerDown={(event) => start(event, handle)} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
          ))}
        </div>
      </div>
      <p id="photo-editor-crop-hint" className={styles.hint}>{hint}</p>
    </div>
  );
}
