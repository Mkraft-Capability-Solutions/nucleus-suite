import "server-only";

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { HttpError } from "@/server/platform/http";
import { base32Encode, clientHash, decoyPasswordHash, emailHmac, otpauthUri, PlatformSecretsMissing, sha256, verifyPassword } from "./crypto";
import { BREAK_GLASS } from "./policy";

/** Break-glass sign-in for the single platform administrator (ADR NEW_0015). Every attempt is recorded. */

export const breakGlassLoginSchema = z.object({
  email: z.string().trim().min(3).max(320),
  password: z.string().min(1).max(1024),
  /** Empty on the first sign-in of an account without an authenticator: the response then carries the enrolment. */
  totp: z.string().trim().regex(/^\d{6}$/).or(z.literal("")),
});

/** First sign-in: the authenticator to add (shown once; the secret is never stored in the browser). */
export type OperatorEnrolment = { otpauthUri: string; secret: string };
export type BreakGlassResult = { kind: "session"; token: string; expiresAt: Date } | { kind: "enrol"; enrolment: OperatorEnrolment };

export type LoginOutcome = "success" | "bad_credentials" | "bad_totp" | "rate_limited" | "disabled" | "not_configured";

const hex = (value: Buffer) => value.toString("hex");

/** Client identity for throttling: first forwarded hop, else the real-ip header. Only its HMAC is stored. */
export function clientIdFrom(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip")?.trim() || "unknown";
}

async function record(emailKey: string, clientKey: string, outcome: LoginOutcome) {
  await sqlClient`insert into platform.login_attempts (email_hmac, client_hash, outcome) values (decode(${emailKey}, 'hex'), decode(${clientKey}, 'hex'), ${outcome})`;
}

const genericFailure = () => new HttpError({ status: 401, code: "UNAUTHORIZED", message: "Sign-in failed. Check the email, password and authenticator code." });

/** Pure throttle decision, exported for tests. */
export function isThrottled(counts: { account: number; client: number }) {
  return counts.account >= BREAK_GLASS.maxFailuresPerAccount || counts.client >= BREAK_GLASS.maxFailuresPerClient;
}

export async function breakGlassLogin(input: z.infer<typeof breakGlassLoginSchema>, headers: Headers): Promise<BreakGlassResult> {
  let emailKey: string;
  let clientKey: string;
  try {
    emailKey = hex(emailHmac(input.email));
    clientKey = hex(clientHash(clientIdFrom(headers)));
  } catch (error) {
    if (error instanceof PlatformSecretsMissing) throw new HttpError({ status: 503, code: "SERVICE_UNAVAILABLE", message: "Platform sign-in is not configured." });
    throw error;
  }

  const [counts] = (await sqlClient`
    select
      count(*) filter (where email_hmac = decode(${emailKey}, 'hex'))::int as account,
      count(*) filter (where client_hash = decode(${clientKey}, 'hex'))::int as client
    from platform.login_attempts
    where outcome <> 'success' and created_at > now() - make_interval(mins => ${BREAK_GLASS.attemptWindowMinutes})
      and (email_hmac = decode(${emailKey}, 'hex') or client_hash = decode(${clientKey}, 'hex'))
  `) as Array<{ account: number; client: number }>;
  if (isThrottled(counts ?? { account: 0, client: 0 })) {
    await record(emailKey, clientKey, "rate_limited");
    throw new HttpError({ status: 429, code: "RATE_LIMITED", message: "Too many sign-in attempts. Try again later.", retryable: true });
  }

  const [operator] = (await sqlClient`
    select id, password_hash, status, role_code from platform.operators where email_hmac = decode(${emailKey}, 'hex') limit 1
  `) as Array<{ id: string; password_hash: string; status: string; role_code: string }>;

  const passwordOk = await verifyPassword(input.password, operator?.password_hash ?? (await decoyPasswordHash()));
  if (!operator || !passwordOk) {
    await record(emailKey, clientKey, "bad_credentials");
    throw genericFailure();
  }
  if (operator.status !== "active") {
    await record(emailKey, clientKey, "disabled");
    throw genericFailure();
  }

  const [enrol] = (await sqlClient`select platform.operator_needs_enrolment(${operator.id}::uuid) as needed`) as Array<{ needed: boolean }>;
  if (enrol?.needed && !input.totp) {
    const [issued] = (await sqlClient`select encode(platform.begin_operator_enrolment(${operator.id}::uuid), 'hex') as secret`) as Array<{ secret: string }>;
    const secret = Buffer.from(issued!.secret, "hex");
    const account = operator.role_code === "platform_owner" ? "platform-owner" : "platform-admin";
    return { kind: "enrol", enrolment: { otpauthUri: otpauthUri(secret, BREAK_GLASS.issuer, account), secret: base32Encode(secret) } };
  }
  if (!input.totp) {
    await record(emailKey, clientKey, "bad_totp");
    throw genericFailure();
  }

  // The TOTP code is verified inside the database against a secret app_runtime cannot read; the same function consumes
  // the step, opens the session (hash only), records the success and the audit row (migration 0057).
  const token = randomBytes(BREAK_GLASS.tokenBytes).toString("base64url");
  let expiresAt: Date;
  try {
    const tokenKey = hex(sha256(token));
    const [row] = (enrol?.needed
      ? await sqlClient`
        select platform.complete_operator_enrolment(${operator.id}::uuid, ${input.totp}, decode(${tokenKey}, 'hex'),
          ${BREAK_GLASS.sessionMinutes}, decode(${emailKey}, 'hex'), decode(${clientKey}, 'hex')) as expires_at`
      : await sqlClient`
        select platform.open_operator_session(${operator.id}::uuid, ${input.totp}, decode(${tokenKey}, 'hex'),
          ${BREAK_GLASS.sessionMinutes}, decode(${emailKey}, 'hex'), decode(${clientKey}, 'hex')) as expires_at`) as Array<{ expires_at: string | Date }>;
    expiresAt = new Date(row!.expires_at); // the function returns a value or raises
  } catch (error) {
    const message = (error as { message?: string; cause?: { message?: string } })?.cause?.message ?? (error as { message?: string })?.message ?? "";
    if (message.trim() !== "BAD_TOTP") throw error;
    await record(emailKey, clientKey, "bad_totp");
    throw genericFailure();
  }
  return { kind: "session", token, expiresAt };
}

/** A hidden operator account: the break-glass admin (L0) or the platform owner (L1). */
export type OperatorIdentity = { id: string; role: "platform_admin" | "platform_owner" };

/** The active operator for this cookie token, or null. */
export async function operatorForSessionToken(token: string | null | undefined): Promise<OperatorIdentity | null> {
  if (!token || token.length > 128) return null;
  const tokenKey = hex(sha256(token));
  const [row] = (await sqlClient`
    select s.operator_id, o.role_code from platform.operator_sessions s join platform.operators o on o.id = s.operator_id
    where s.token_hash = decode(${tokenKey}, 'hex') and s.revoked_at is null and s.expires_at > now() and o.status = 'active'
    limit 1
  `) as Array<{ operator_id: string; role_code: OperatorIdentity["role"] }>;
  return row ? { id: row.operator_id, role: row.role_code } : null;
}

export async function revokeSessionToken(token: string | null | undefined): Promise<void> {
  if (!token) return;
  await sqlClient`select platform.close_operator_session(${token})`;
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(rest.join("="));
    } catch {
      return null; // Malformed cookie value: treated as absent, never a 500.
    }
  }
  return null;
}
