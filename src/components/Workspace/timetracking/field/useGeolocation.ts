"use client";

import { useCallback, useState } from "react";
import type { GeoPoint } from "@/lib/field-visits/visits";

export type GeoState =
  | { status: "idle" }
  | { status: "capturing" }
  | { status: "ready"; point: Required<GeoPoint> }
  | { status: "error"; reason: "denied" | "unavailable" | "unsupported" };

/** Geolocation timeout and freshness (ms): a fix older than this is not reused for a check-in. */
const GEO_TIMEOUT_MS = 20_000;
const GEO_MAX_AGE_MS = 60_000;

/** One-shot device location, captured on an explicit user action (never on page load). */
export function useGeolocation(): { state: GeoState; capture: () => void } {
  const [state, setState] = useState<GeoState>({ status: "idle" });
  const capture = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setState({ status: "error", reason: "unsupported" });
      return;
    }
    setState({ status: "capturing" });
    navigator.geolocation.getCurrentPosition(
      (position) => setState({ status: "ready", point: { lat: position.coords.latitude, lng: position.coords.longitude, accuracyM: position.coords.accuracy } }),
      (error) => setState({ status: "error", reason: error.code === error.PERMISSION_DENIED ? "denied" : "unavailable" }),
      { enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS, maximumAge: GEO_MAX_AGE_MS },
    );
  }, []);
  return { state, capture };
}

export const GEO_ERROR_KEY: Record<"denied" | "unavailable" | "unsupported", string> = {
  denied: "location_denied",
  unavailable: "location_unavailable",
  unsupported: "location_unsupported",
};
