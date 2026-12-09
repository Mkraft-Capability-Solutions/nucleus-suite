import "server-only";

import { after } from "next/server";

/**
 * Runs a side effect without blocking the caller. Inside a request (route handler, server function) it uses Next.js
 * `after`, so the platform keeps the function alive until the task settles; outside a request scope (scripts, jobs,
 * tests) `after` throws and the task runs detached. Task errors are captured and logged by code only.
 */
export function runInBackground(event: string, task: () => Promise<unknown>): void {
  const guarded = async () => {
    try {
      await task();
    } catch (error) {
      const code = error && typeof error === "object" && typeof (error as { name?: unknown }).name === "string" ? (error as { name: string }).name : "UNKNOWN";
      console.warn(JSON.stringify({ module: "email", event: `${event}.failed`, code }));
    }
  };
  try {
    after(guarded);
  } catch {
    // Not inside a request scope: run detached; `guarded` never rejects.
    void guarded();
  }
}
