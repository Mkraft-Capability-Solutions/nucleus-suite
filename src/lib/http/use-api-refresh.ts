"use client";

import { useEffect, useRef } from "react";
import { onApiRefreshed } from "./coalesce-fetch";

/**
 * Re-reads `path` when the fetch layer's background refresh returned a different answer than the cached one it
 * served first (instant render from cache, then the live data replaces it without a reload).
 * `path` is the same-origin URL the hook fetched (pathname + query); null subscribes to nothing.
 */
export function useApiRefresh(path: string | null, reload: () => void): void {
  const reloadRef = useRef(reload);
  useEffect(() => { reloadRef.current = reload; }, [reload]);
  useEffect(() => {
    if (!path) return undefined;
    const target = new URL(path, window.location.origin);
    const wanted = `${target.pathname}${target.search}`;
    return onApiRefreshed((changed) => { if (changed === wanted) reloadRef.current(); });
  }, [path]);
}
