"use client";

import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { FileText, FileUp, RefreshCw, Trash2 } from "lucide-react";
import { AppModal } from "@/components/ui/overlay/AppOverlay";
import { cx } from "@/components/ui/dialog-kit";
import styles from "./Upload.module.css";

/**
 * Shared parts of the two document upload popups (UploadDrawer, VaultUploadModal).
 *
 * `UploadDialog` is the kit "form" container (AppModal size "form", the size KitDialog gives every form) built
 * locally because the uploads open the on-device photo editor, a separate dialog on top: while it is open the form
 * must not pull focus back (disableEnforceFocus), which KitDialog does not expose. Same close rules as KitDialog:
 * a stray backdrop click never discards the form, Escape and the close button do, nothing closes while busy.
 */
export function UploadDialog({ labelledBy, busy, editorOpen, onClose, children }: {
  labelledBy: string;
  busy: boolean;
  editorOpen: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <AppModal size="form" open disableEnforceFocus={editorOpen} aria-labelledby={labelledBy}
      onClose={(_event, reason) => { if (busy || editorOpen || reason === "backdropClick") return; onClose(); }}>
      {children}
    </AppModal>
  );
}

/** "12.4 MB" with the locale's digits and unit names (Intl unit formatting). */
export function formatFileSize(bytes: number, locale: string): string {
  const units = [["megabyte", 1024 * 1024], ["kilobyte", 1024]] as const;
  for (const [unit, size] of units) {
    if (bytes >= size) return new Intl.NumberFormat(locale || undefined, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 1 }).format(bytes / size);
  }
  return new Intl.NumberFormat(locale || undefined, { style: "unit", unit: "byte", unitDisplay: "short" }).format(bytes);
}

/** The file's extension in capitals ("PDF"), the format a person recognises; empty when the name has none. */
export function fileFormat(file: File): string {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(file.name);
  return match?.[1]?.toUpperCase() ?? "";
}

export type DropZoneLabels = { drop: string; choose: string; replace: string; remove: string; ready: string };

/**
 * Drag-and-drop target with a "choose" button (keyboard path) and, once a file is picked, a file row with its name,
 * format and size and ways to replace or remove it. Type and size are checked by the caller in `onPick`.
 */
export function DropZone({ id, file, accept, locale, labels, hint, error, disabled, onPick, onClear }: {
  id: string;
  file: File | null;
  accept: string;
  locale: string;
  labels: DropZoneLabels;
  hint: string;
  error?: string;
  disabled?: boolean;
  onPick: (file: File | null) => void;
  onClear: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (!disabled) onPick(event.dataTransfer.files?.[0] ?? null);
  };
  const describedBy = error ? `${id}-error` : `${id}-hint`;
  return (
    <div className={styles.zoneWrap}>
      <div className={cx(styles.zone, dragging && styles.zoneActive, file && styles.zoneFilled, error && styles.zoneInvalid)}
        onDragOver={(event) => { event.preventDefault(); if (!disabled) setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={drop}>
        {file ? (
          <div className={styles.fileRow}>
            <span className={styles.fileIcon} aria-hidden="true"><FileText size={22} /></span>
            <span className={styles.fileText}>
              <span className={styles.fileName} title={file.name}>{file.name}</span>
              <span className={styles.fileMeta}>{[fileFormat(file), formatFileSize(file.size, locale), labels.ready].filter(Boolean).join(" · ")}</span>
            </span>
            <span className={styles.fileActions}>
              <button type="button" className={styles.fileButton} onClick={() => input.current?.click()} disabled={disabled}>
                <RefreshCw size={16} aria-hidden="true" />{labels.replace}
              </button>
              <button type="button" className={styles.fileButton} onClick={onClear} disabled={disabled} aria-label={`${labels.remove}: ${file.name}`}>
                <Trash2 size={16} aria-hidden="true" />{labels.remove}
              </button>
            </span>
          </div>
        ) : (
          <div className={styles.zoneEmpty}>
            <span className={styles.zoneArt} aria-hidden="true"><FileUp size={26} /></span>
            <span className={styles.zoneText}>{labels.drop}</span>
            <button type="button" className={styles.chooseButton} onClick={() => input.current?.click()} disabled={disabled} aria-describedby={describedBy}>
              {labels.choose}
            </button>
          </div>
        )}
        <input ref={input} id={id} type="file" accept={accept} hidden aria-invalid={error ? true : undefined} aria-describedby={describedBy}
          onChange={(event) => { onPick(event.target.files?.[0] ?? null); event.target.value = ""; }} />
      </div>
      {error
        ? <p id={`${id}-error`} className={styles.error} role="alert">{error}</p>
        : <p id={`${id}-hint`} className={styles.hint}>{hint}</p>}
    </div>
  );
}
