import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { APIRequestContext, APIResponse } from "@playwright/test";

/** Roles exercised by the Nucleus suite. Credentials: NUCLEUS_USER_<ROLE>_EMAIL / NUCLEUS_USER_<ROLE>_PASSWORD. */
export const ROLES = ["SUPERADMIN", "HRADMIN", "PAYROLL", "RECRUITER", "MANAGER", "FINANCE", "AUDITOR", "EMPLOYEE"] as const;
export type Role = (typeof ROLES)[number];

export const BASE_URL = (process.env.NUCLEUS_BASE_URL || "http://localhost:9000").replace(/\/$/, "");
export const REPO_ROOT = path.resolve(__dirname, "..", "..");
export const AUTH_DIR = path.join(REPO_ROOT, "reports", ".auth");
export const LOG_DIR = path.join(REPO_ROOT, "logs");
export const RUN_FILE = path.join(AUTH_DIR, "run.json");
export const SEED_MANIFEST = path.join(AUTH_DIR, "08_seed_manifest.json");

export const authFile = (role: Role): string => path.join(AUTH_DIR, `${role.toLowerCase()}.json`);

export function credentials(role: Role): { email: string; password: string } | null {
  const email = process.env[`NUCLEUS_USER_${role}_EMAIL`];
  const password = process.env[`NUCLEUS_USER_${role}_PASSWORD`];
  return email && password ? { email, password } : null;
}

/** Marker file written by auth.setup.ts when a role signed in successfully. */
export const authOkFile = (role: Role): string => path.join(AUTH_DIR, `${role.toLowerCase()}.ok`);
export const roleReady = (role: Role): boolean => fs.existsSync(authOkFile(role));

export function roleFromProject(projectName: string): Role | null {
  const upper = projectName.toUpperCase();
  return (ROLES as readonly string[]).includes(upper) ? (upper as Role) : null;
}

/** One run id per suite execution (NUCLEUS_RUN_ID overrides); persisted so the tsx persistence check can read it. */
export function runId(): string {
  if (process.env.NUCLEUS_RUN_ID) return process.env.NUCLEUS_RUN_ID;
  try {
    const saved = JSON.parse(fs.readFileSync(RUN_FILE, "utf8")) as { runId?: string };
    if (saved.runId) return saved.runId;
  } catch {
    /* first use in this run: create below */
  }
  const id = `NSRUN${new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)}`;
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  fs.writeFileSync(RUN_FILE, JSON.stringify({ runId: id }));
  return id;
}

export function appendLog(file: string, line: string): void {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.appendFileSync(path.join(LOG_DIR, file), `${new Date().toISOString()} | ${line}\n`);
}

/** Headers every state-changing request sends: unique Idempotency-Key, Origin equal to the base URL, same-origin fetch site. */
export function writeHeaders(key: string = randomUUID()): Record<string, string> {
  return { "Idempotency-Key": key, Origin: BASE_URL, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" };
}

export async function postJson(request: APIRequestContext, url: string, data: unknown, key?: string): Promise<APIResponse> {
  return request.post(url, { data, headers: writeHeaders(key), failOnStatusCode: false });
}

export async function getJson<T = unknown>(request: APIRequestContext, url: string): Promise<{ status: number; body: T | null }> {
  const response = await request.get(url, { headers: { Accept: "application/json" }, failOnStatusCode: false });
  let body: T | null = null;
  try {
    body = (await response.json()) as T;
  } catch {
    body = null;
  }
  return { status: response.status(), body };
}

export async function bodyOf(response: APIResponse): Promise<Record<string, unknown>> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return { raw: (await response.text()).slice(0, 500) };
  }
}

export type Manifest = Record<string, { id: string; table: string; note?: string }>;

export function readManifest(): Manifest {
  try {
    return JSON.parse(fs.readFileSync(SEED_MANIFEST, "utf8")) as Manifest;
  } catch {
    return {};
  }
}

export function recordManifest(name: string, entry: { id: string; table: string; note?: string }): void {
  const manifest = readManifest();
  manifest[name] = entry;
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  fs.writeFileSync(SEED_MANIFEST, JSON.stringify({ runId: { id: runId(), table: "-" }, ...manifest }, null, 2));
}

export const isoDate = (offsetDays = 0): string => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
};

/** Monday of the week containing today + offsetWeeks. */
export const weekStart = (offsetWeeks = 0): string => {
  const date = new Date();
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day + offsetWeeks * 7);
  return date.toISOString().slice(0, 10);
};
