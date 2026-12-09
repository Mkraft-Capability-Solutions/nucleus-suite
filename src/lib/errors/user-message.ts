import { getMessagesForLocale, translate } from "@/lib/i18n";

type ErrorKey =
  | "network"
  | "invalid"
  | "signedOut"
  | "forbidden"
  | "notFound"
  | "conflict"
  | "tooLarge"
  | "rateLimited"
  | "unavailable"
  | "generic";

const FALLBACKS: Record<ErrorKey, string> = {
  network: "We can't reach the server. Check your connection and try again.",
  invalid: "Some details aren't valid. Check the highlighted fields and try again.",
  signedOut: "Your session has ended. Sign in again to continue.",
  forbidden: "You don't have access to this. Ask your administrator if you need it.",
  notFound: "This item no longer exists or was moved.",
  conflict: "Someone else changed this just now. Refresh and try again.",
  tooLarge: "The file or request is too large. Use a smaller one.",
  rateLimited: "Too many requests. Wait a moment and try again.",
  unavailable: "The service is busy or under maintenance. Try again in a few minutes.",
  generic: "Something went wrong. Try again; if it keeps happening, contact your administrator.",
};

const HTTP_CODE = /^HTTP_(\d{3})$/;

function readStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null) return null;
  const record = error as Record<string, unknown>;
  for (const field of ["status", "statusCode"]) {
    const value = record[field];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  const code = record.code;
  if (typeof code === "string") {
    const match = HTTP_CODE.exec(code);
    if (match) return Number(match[1]);
  }
  return null;
}

function keyFor(error: unknown): ErrorKey {
  const status = readStatus(error);
  if (status === null) return error instanceof TypeError ? "network" : "generic";
  if (status === 400 || status === 422) return "invalid";
  if (status === 401) return "signedOut";
  if (status === 403) return "forbidden";
  if (status === 404) return "notFound";
  if (status === 409) return "conflict";
  if (status === 413) return "tooLarge";
  if (status === 429) return "rateLimited";
  if (status >= 500 && status <= 599) return "unavailable";
  return "generic";
}

function activeLocale(locale?: string | null): string {
  if (locale) return locale;
  return typeof document !== "undefined" ? document.documentElement.lang || "" : "";
}

/** Localised, user-safe text for any failure: never exposes an HTTP status, internal code or server/exception text. */
export function userErrorMessage(error: unknown, locale?: string | null): string {
  const key = keyFor(error);
  return translate(getMessagesForLocale(activeLocale(locale)), `common.errors.${key}`, FALLBACKS[key]);
}
