/**
 * Offline avatar: initials on a neutral tile, generated in the browser.
 * Replaces the external ui-avatars.com service so employee names never leave the app.
 * An SVG data URI cannot read CSS variables, so the tile reads the live accent tokens in the browser and the typed
 * design-token default elsewhere.
 */
import { readTokenColor } from "@/lib/token-color";

export function avatarInitials(name: string | null | undefined): string {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : "";
  return (first + last).toUpperCase().replace(/[^\p{L}\p{N}]/gu, "") || "?";
}

export function avatarDataUri(name: string | null | undefined): string {
  const tile = readTokenColor("--signal", "accent-default");
  const text = readTokenColor("--on-signal", "text-on-accent");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="${tile}"/><text x="50%" y="50%" dy=".35em" text-anchor="middle" font-family="system-ui,sans-serif" font-size="36" font-weight="600" fill="${text}">${avatarInitials(name)}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** Site artwork folders (logos, icons): an avatar pointing here is brand art, not a person's photo. */
const SITE_ART_PREFIXES = ["/images/", "/icons/"];

/** The person's photo URL, or null when there is none or it is site artwork, so initials are shown instead. */
export function personPhoto(url: string | null | undefined): string | null {
  const value = (url ?? "").trim();
  if (!value) return null;
  return SITE_ART_PREFIXES.some((prefix) => value.startsWith(prefix)) ? null : value;
}
