"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import NextImage from "next/image";
import { Dialog } from "@base-ui/react/dialog";
import { Check, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCcwSquare, RotateCwSquare, UserRound, X } from "lucide-react";
import { Alert, Button, cx, theme } from "@/design/redesign/ui";
import { useT } from "@/hooks/useT";
import CropStage from "./CropStage";
import {
  acceptedMimes, applyRatio, ASPECT_PRESETS, ASPECT_RATIOS, initialCrop, MAX_STRAIGHTEN, MAX_ZOOM, normaliseQuarter, orientedSize, zoomOf, zoomRect,
  type AspectPreset, type CropRect,
} from "./crop-math";
import { ADJUSTMENT_KEYS, ADJUSTMENT_RANGE, NEUTRAL_ADJUSTMENTS, type Adjustments } from "./filters";
import { exportImage, initialsAvatar, loadImage, naturalSize, NEUTRAL_TRANSFORM, tokenValue, type Transform } from "./render";
import styles from "./PhotoEditor.module.css";

export const PHOTO_EDITOR_NS = "components.PhotoEditor";
const STRAIGHTEN_STEP = 0.5;
const ZOOM_STEP = 0.01;
const ADJUSTMENT_FALLBACK = { brightness: "Brightness", contrast: "Contrast", saturation: "Saturation" } as const;
const AVATAR_PRESETS: AspectPreset[] = ["circle", "square"];

export type PhotoEditorRequest = {
  /** The chosen image; null opens the initials-avatar generator. */
  file: File | null;
  /** "avatar" starts in square avatar mode (512 px). */
  kind: "photo" | "avatar";
  /** The destination's <input accept>; decides the output type. */
  accept?: string;
  /** The destination's byte limit for the saved file. */
  maxBytes?: number;
  /** Person name for the initials avatar; omitted hides that option. */
  name?: string;
};

type Mode = "photo" | "initials";

/** Shared on-device photo editor: crop, zoom, rotate, flip, adjust, avatar. Resolves the edited File or null on cancel. */
export default function PhotoEditor({ request, onDone }: { request: PhotoEditorRequest; onDone: (file: File | null) => void }) {
  const { t, locale } = useT();
  const L = (key: string, fallback: string, params?: Record<string, string | number>) => t(`${PHOTO_EDITOR_NS}.${key}`, fallback, params);
  const id = useId();
  const scope = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [mode, setMode] = useState<Mode>(request.file ? "photo" : "initials");
  const [avatar, setAvatar] = useState(request.kind === "avatar");
  const [aspect, setAspect] = useState<AspectPreset>(request.kind === "avatar" ? "circle" : "free");
  const [transform, setTransform] = useState<Transform>(NEUTRAL_TRANSFORM);
  const [crop, setCrop] = useState<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const [adjustments, setAdjustments] = useState<Adjustments>(NEUTRAL_ADJUSTMENTS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [initialsPreview, setInitialsPreview] = useState<{ file: File; url: string } | null>(null);
  const mimes = useMemo(() => acceptedMimes(request.accept), [request.accept]);

  useEffect(() => {
    if (!request.file) return;
    let url = "";
    let live = true;
    loadImage(request.file).then((loaded) => {
      url = loaded.url;
      if (!live) return;
      setImage(loaded.image);
      const ratio = ASPECT_RATIOS[request.kind === "avatar" ? "circle" : "free"];
      setCrop(initialCrop(naturalSize(loaded.image), ratio));
    }, () => { if (live) setLoadError(true); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [request.file, request.kind]);

  // Initials preview, regenerated when the theme scope is ready.
  useEffect(() => {
    if (mode !== "initials" || !request.name || !scope.current || mimes.length === 0) return;
    let live = true;
    let url = "";
    void initialsAvatar(request.name, locale, scope.current, { mimes, maxBytes: request.maxBytes, name: "avatar" }).then((file) => {
      if (!live || !file) return;
      url = URL.createObjectURL(file);
      setInitialsPreview({ file, url });
    });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [mode, request.name, request.maxBytes, mimes, locale]);

  const frame = image ? orientedSize(naturalSize(image), transform.turns) : { width: 1, height: 1 };
  const ratio = ASPECT_RATIOS[aspect];
  const zoom = image ? zoomOf(crop, ratio, frame) : 1;

  function chooseAspect(next: AspectPreset) {
    setAspect(next);
    setCrop((current) => applyRatio(current, ASPECT_RATIOS[next], frame));
  }
  function toggleAvatar() {
    const next = !avatar;
    setAvatar(next);
    if (next && !AVATAR_PRESETS.includes(aspect)) chooseAspect("circle");
  }
  function turn(by: number) {
    if (!image) return;
    const turns = normaliseQuarter(transform.turns + by);
    setTransform((current) => ({ ...current, turns }));
    setCrop(initialCrop(orientedSize(naturalSize(image), turns), ratio));
  }
  function reset() {
    if (!image) return;
    setTransform(NEUTRAL_TRANSFORM);
    setAdjustments(NEUTRAL_ADJUSTMENTS);
    const nextAspect: AspectPreset = request.kind === "avatar" ? "circle" : "free";
    setAspect(nextAspect);
    setAvatar(request.kind === "avatar");
    setCrop(initialCrop(naturalSize(image), ASPECT_RATIOS[nextAspect]));
  }

  async function save() {
    setError(null);
    if (mimes.length === 0) { setError(L("error_type", "This destination does not accept edited images.")); return; }
    if (mode === "initials") {
      if (initialsPreview) onDone(initialsPreview.file);
      return;
    }
    if (!image || !scope.current) return;
    setBusy(true);
    const file = await exportImage(image, transform, crop, adjustments, {
      kind: avatar ? "avatar" : "photo", mimes, maxBytes: request.maxBytes, name: request.file?.name ?? "photo", background: tokenValue(scope.current, "--hr-surface"),
    }).catch(() => null);
    setBusy(false);
    if (!file) { setError(L("error_encode", "The edited image could not be made small enough. Crop it tighter and try again.")); return; }
    onDone(file);
  }

  const slider = (key: string, label: string, value: number, min: number, max: number, step: number, onChange: (value: number) => void, display: string) => (
    <div className={styles.slider} key={key}>
      <label htmlFor={`${id}-${key}`}><span>{label}</span><output htmlFor={`${id}-${key}`}>{display}</output></label>
      <input id={`${id}-${key}`} type="range" min={min} max={max} step={step} value={value} disabled={busy} onChange={(event) => onChange(Number(event.target.value))} />
    </div>
  );
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const degrees = new Intl.NumberFormat(locale, { style: "unit", unit: "degree", unitDisplay: "narrow", maximumFractionDigits: 1 });
  const times = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const toggle = (pressed: boolean, label: string, onClick: () => void, icon?: ReactNode) => (
    <button type="button" className={cx(styles.chip, pressed && styles.chipOn)} aria-pressed={pressed} onClick={onClick} disabled={busy}>{icon}{label}</button>
  );
  const aspectLabels: Record<AspectPreset, string> = {
    free: L("aspect_free", "Free"), square: L("aspect_square", "1:1"), portrait: L("aspect_portrait", "4:5"), wide: L("aspect_wide", "16:9"), circle: L("aspect_circle", "Circle"),
  };

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open && !busy) onDone(null); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className={cx(theme.scope, styles.backdrop)} />
        <Dialog.Popup className={cx(theme.scope, styles.popup)} data-testid="photo-editor">
          <div ref={scope} className={styles.header}>
            <div className={styles.headText}>
              <Dialog.Title className={styles.title}>{L("title", "Edit photo")}</Dialog.Title>
              <Dialog.Description className={styles.subtitle}>{L("subtitle", "Edited on this device. Location and camera details are removed when saved.")}</Dialog.Description>
            </div>
            <Dialog.Close className={styles.close} aria-label={L("close", "Close")} disabled={busy}><X aria-hidden="true" /></Dialog.Close>
          </div>
          <div className={styles.body}>
            {error && <Alert tone="danger">{error}</Alert>}
            {(request.file || request.name) && (
              <div className={styles.modeRow} role="group" aria-label={L("mode", "Picture source")}>
                {request.file && toggle(mode === "photo", L("mode_photo", "Photo"), () => setMode("photo"))}
                {request.name && toggle(mode === "initials", L("mode_initials", "Initials avatar"), () => setMode("initials"), <UserRound size={16} aria-hidden="true" />)}
              </div>
            )}
            {mode === "initials" ? (
              <div className={styles.initials}>
                {initialsPreview
                  ? <NextImage unoptimized className={styles.initialsImg} src={initialsPreview.url} alt={L("initials_alt", "Initials avatar for {name}", { name: request.name ?? "" })} width={160} height={160} />
                  : <span className={styles.skeleton} aria-hidden="true" />}
                <p className={styles.hint}>{L("initials_hint", "A square 512 px avatar with your initials on a theme colour.")}</p>
              </div>
            ) : loadError ? (
              <Alert tone="danger">{L("error_load", "This image could not be opened. Choose a PNG, JPEG or WebP photo.")}</Alert>
            ) : !image ? (
              <span className={styles.skeletonStage} aria-busy="true" aria-label={L("loading", "Loading image")} />
            ) : (
              <div className={styles.layout}>
                <CropStage image={image} transform={transform} crop={crop} ratio={ratio} round={aspect === "circle"} adjustments={adjustments} onCrop={setCrop}
                  label={L("crop_label", "Crop area")} hint={L("crop_hint", "Drag to move, drag a corner to resize, pinch or scroll to zoom. Keyboard: arrow keys move, Alt + arrows resize, Shift for bigger steps.")} />
                <div className={styles.controls}>
                  <fieldset className={styles.group}>
                    <legend>{L("aspect", "Crop shape")}</legend>
                    <div className={styles.chips}>{(avatar ? AVATAR_PRESETS : ASPECT_PRESETS).map((preset) => <span key={preset}>{toggle(aspect === preset, aspectLabels[preset], () => chooseAspect(preset))}</span>)}</div>
                    {toggle(avatar, L("create_avatar", "Create avatar (512 px square)"), toggleAvatar, <UserRound size={16} aria-hidden="true" />)}
                  </fieldset>
                  <fieldset className={styles.group}>
                    <legend>{L("geometry", "Position")}</legend>
                    {slider("zoom", L("zoom", "Zoom"), zoom, 1, MAX_ZOOM, ZOOM_STEP, (value) => setCrop((current) => zoomRect(current, value, ratio, frame)), L("zoom_value", "{value}×", { value: times.format(zoom) }))}
                    {slider("straighten", L("straighten", "Straighten"), transform.straighten, -MAX_STRAIGHTEN, MAX_STRAIGHTEN, STRAIGHTEN_STEP, (value) => setTransform((current) => ({ ...current, straighten: value })), degrees.format(transform.straighten))}
                    <div className={styles.buttons}>
                      <Button size="sm" icon={RotateCcwSquare} onClick={() => turn(-1)} disabled={busy}>{L("rotate_left", "Rotate left")}</Button>
                      <Button size="sm" icon={RotateCwSquare} onClick={() => turn(1)} disabled={busy}>{L("rotate_right", "Rotate right")}</Button>
                      <Button size="sm" icon={FlipHorizontal2} aria-pressed={transform.flipX} onClick={() => setTransform((current) => ({ ...current, flipX: !current.flipX }))} disabled={busy}>{L("flip_horizontal", "Flip horizontal")}</Button>
                      <Button size="sm" icon={FlipVertical2} aria-pressed={transform.flipY} onClick={() => setTransform((current) => ({ ...current, flipY: !current.flipY }))} disabled={busy}>{L("flip_vertical", "Flip vertical")}</Button>
                    </div>
                  </fieldset>
                  <fieldset className={styles.group}>
                    <legend>{L("adjust", "Adjust")}</legend>
                    {ADJUSTMENT_KEYS.map((key) => slider(key, L(key, ADJUSTMENT_FALLBACK[key]), adjustments[key], ADJUSTMENT_RANGE.min, ADJUSTMENT_RANGE.max, ADJUSTMENT_RANGE.step, (value) => setAdjustments((current) => ({ ...current, [key]: value })), percent.format(adjustments[key] / 100)))}
                  </fieldset>
                  <Button size="sm" variant="ghost" icon={RotateCcw} onClick={reset} disabled={busy}>{L("reset", "Reset")}</Button>
                </div>
              </div>
            )}
          </div>
          <div className={styles.footer}>
            <Button onClick={() => onDone(null)} disabled={busy}>{L("cancel", "Cancel")}</Button>
            <Button variant="primary" icon={Check} loading={busy} onClick={() => void save()} disabled={mode === "initials" ? !initialsPreview : !image}>{L("apply", "Use this picture")}</Button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
