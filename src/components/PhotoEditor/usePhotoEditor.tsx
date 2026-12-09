"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import PhotoEditor, { type PhotoEditorRequest } from "./PhotoEditor";
import { isEditableImage } from "./crop-math";

/**
 * Opens the shared photo editor and resolves with the edited File (or null when cancelled).
 * Render `editor` once in the component; `edit` passes non-raster files (PDF, SVG, Word…) straight through.
 */
export function usePhotoEditor(): {
  editor: ReactNode;
  open: boolean;
  edit: (request: PhotoEditorRequest) => Promise<File | null>;
  editIfImage: (file: File, request: Omit<PhotoEditorRequest, "file">) => Promise<File | null>;
} {
  const [request, setRequest] = useState<PhotoEditorRequest | null>(null);
  const resolver = useRef<((file: File | null) => void) | null>(null);

  const edit = useCallback((next: PhotoEditorRequest) => new Promise<File | null>((resolve) => {
    resolver.current?.(null);
    resolver.current = resolve;
    setRequest(next);
  }), []);

  const editIfImage = useCallback((file: File, rest: Omit<PhotoEditorRequest, "file">) => (isEditableImage(file.type) ? edit({ ...rest, file }) : Promise.resolve(file)), [edit]);

  const done = useCallback((file: File | null) => {
    const resolve = resolver.current;
    resolver.current = null;
    setRequest(null);
    resolve?.(file);
  }, []);

  return { editor: request ? <PhotoEditor request={request} onDone={done} /> : null, open: request !== null, edit, editIfImage };
}

export default usePhotoEditor;
