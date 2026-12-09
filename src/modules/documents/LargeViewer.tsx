"use client";

import { useEffect, useState, type KeyboardEvent } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { ChevronLeft, ChevronRight, Download, Maximize, MoveHorizontal, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import { IconButton, Input, cx, theme, ui } from "@/design/redesign/ui";
import { useVaultText } from "./vault-i18n";
import { ZOOM_MAX, ZOOM_MIN, ZOOM_STEP, nextRotation, pdfFragment, zoomBy, type FitMode } from "./vault-model";
import styles from "./Documents.module.css";

import own from './LargeViewer.module.css';
/**
 * "View larger": a near-fullscreen lightbox (full-screen sheet on phones). Base UI's Dialog traps and
 * restores focus and closes on Esc. Images: zoom, fit width / fit page, rotate. PDFs use the browser's
 * own viewer through URL fragments (page, zoom, fit), so page navigation needs no PDF library; the
 * page count is not known to the client, so "next" stops only where the browser viewer does.
 * Keys: + / - zoom, 0 fit page, W fit width, R rotate (images), PageUp / PageDown pages (PDF).
 */
export default function LargeViewer({ title, subtitle, src, mime, downloadHref, onClose }: {
  title: string; subtitle?: string; src: string; mime: string; downloadHref: string | null; onClose: () => void;
}) {
  const { tx, number } = useVaultText();
  const isImage = mime.startsWith("image/");
  const isPdf = mime === "application/pdf";
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState<FitMode>("page");
  const [rotation, setRotation] = useState(0);
  const [page, setPage] = useState(1);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);

  // Image dimensions are read from the file itself (an external resource), to size the zoomed canvas.
  useEffect(() => {
    if (!isImage) return;
    let live = true;
    const probe = new window.Image();
    probe.onload = () => { if (live) setNatural({ width: probe.naturalWidth, height: probe.naturalHeight }); };
    probe.src = src;
    return () => { live = false; };
  }, [isImage, src]);

  const zoomIn = () => { setFit("custom"); setZoom((value) => zoomBy(value, ZOOM_STEP)); };
  const zoomOut = () => { setFit("custom"); setZoom((value) => zoomBy(value, -ZOOM_STEP)); };
  const fitWidth = () => { setFit("width"); setZoom(1); };
  const fitPage = () => { setFit("page"); setZoom(1); };
  const goPage = (value: number) => setPage(Math.max(1, Math.floor(value) || 1));

  function onKey(event: KeyboardEvent) {
    if ((event.target as HTMLElement).tagName === "INPUT") return;
    if (event.key === "+" || event.key === "=") { event.preventDefault(); zoomIn(); }
    else if (event.key === "-") { event.preventDefault(); zoomOut(); }
    else if (event.key === "0") fitPage();
    else if (event.key.toLowerCase() === "w") fitWidth();
    else if (isImage && event.key.toLowerCase() === "r") setRotation(nextRotation);
    else if (isPdf && event.key === "PageDown") { event.preventDefault(); goPage(page + 1); }
    else if (isPdf && event.key === "PageUp") { event.preventDefault(); goPage(page - 1); }
  }

  const sideways = rotation % 180 !== 0;
  const imageSized = Boolean(natural && fit === "custom");
  const imageSize = natural ? { width: `${(sideways ? natural.height : natural.width) * zoom}px`, height: `${(sideways ? natural.width : natural.height) * zoom}px` } : undefined;
  const zoomLabel = fit === "custom" ? tx("zoom_percent", { value: number(Math.round(zoom * 100)) }) : tx(fit === "width" ? "fit_width" : "fit_page");

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className={cx(theme.scope, ui.backdrop, ui.dialogBackdrop)} />
        <Dialog.Popup className={cx(theme.scope, styles.large)} onKeyDown={onKey} aria-describedby="large-viewer-keys">
          <header className={styles.largeHead}>
            <div className={styles.viewerTitles}>
              <Dialog.Title className={styles.viewerTitle} title={title}>{title}</Dialog.Title>
              {subtitle && <p className={styles.viewerSub}>{subtitle}</p>}
              <p id="large-viewer-keys" className={styles.srOnly}>{tx(isPdf ? "large_keys_pdf" : isImage ? "large_keys_image" : "large_keys")}</p>
            </div>
            <div className={styles.largeTools} role="toolbar" aria-label={tx("large_tools")}>
              <IconButton icon={ZoomOut} label={tx("zoom_out")} onClick={zoomOut} disabled={fit === "custom" && zoom <= ZOOM_MIN} />
              <span className={styles.zoomValue} aria-live="polite">{zoomLabel}</span>
              <IconButton icon={ZoomIn} label={tx("zoom_in")} onClick={zoomIn} disabled={fit === "custom" && zoom >= ZOOM_MAX} />
              <IconButton icon={MoveHorizontal} label={tx("fit_width")} onClick={fitWidth} aria-pressed={fit === "width"} />
              <IconButton icon={Maximize} label={tx("fit_page")} onClick={fitPage} aria-pressed={fit === "page"} />
              {isImage && <IconButton icon={RotateCw} label={tx("rotate")} onClick={() => setRotation(nextRotation)} />}
              {isPdf && (
                <span className={styles.pager}>
                  <IconButton icon={ChevronLeft} label={tx("page_previous")} onClick={() => goPage(page - 1)} disabled={page <= 1} />
                  <Input type="number" min={1} inputMode="numeric" className={styles.pageInput} aria-label={tx("page_number")} value={page} onChange={(event) => goPage(Number(event.target.value))} />
                  <IconButton icon={ChevronRight} label={tx("page_next")} onClick={() => goPage(page + 1)} />
                </span>
              )}
              {downloadHref && <IconButton icon={Download} label={tx("download")} onClick={() => { window.location.href = downloadHref; }} />}
              <Dialog.Close className={cx(ui.button, ui.ghost, ui.iconButton)} aria-label={tx("close")} title={tx("close")}><X aria-hidden="true" /></Dialog.Close>
            </div>
          </header>
          <div className={cx(styles.largeStage, fit === "custom" && styles.largeStageScroll)}>
            {isImage ? (
              <div role="img" aria-label={title}
                className={cx(styles.largeImage, fit === "width" && styles.largeFitWidth, fit === "page" && styles.largeFitPage, own.image, imageSized && own.imageSized)}
                style={{ '--ic-1': `url("${src}")`, '--ic-2': `rotate(${rotation}deg)`, '--ic-3': imageSize?.width, '--ic-4': imageSize?.height }} />
            ) : (
              <div className={cx(styles.largeFrameWrap, !isPdf && fit === "custom" && own.scaled)} style={!isPdf && fit === "custom" ? { '--ic-1': `scale(${zoom})` } : undefined}>
                {/* The fragment changes re-render the browser viewer at the new page / zoom. */}
                <iframe key={isPdf ? pdfFragment(page, fit, zoom) : "doc"} className={styles.largeFrame} title={tx("preview_of", { title })} src={isPdf ? `${src}${pdfFragment(page, fit, zoom)}` : src} />
              </div>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
