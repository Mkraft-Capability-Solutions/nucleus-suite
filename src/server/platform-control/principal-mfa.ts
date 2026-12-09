import "server-only";

import { randomBytes } from "node:crypto";
import { z } from "zod";
import { sqlClient } from "@/lib/db";
import type { PlatformAdmin } from "@/server/platform-admin/access";
import { HttpError } from "@/server/platform/http";
import { base32Encode, otpauthUri, sha256 } from "./crypto";
import { BREAK_GLASS, PLATFORM_MFA } from "./policy";
import { actorStatements, mapPlatformSqlError } from "./role-grants";

/**
 * Second factor for platform owners and super admins (ADR NEW_0018 D6), and the supreme admin's TOTP step-up.
 * Secrets live in tables app_runtime cannot read; codes are verified inside the database by SECURITY DEFINER
 * functions (migration 0057), which also open the step-up session. Only the SHA-256 of the cookie token is stored.
 */

export const totpCodeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/) });

type MfaState = "verified" | "setup_required" | "required";
const hex = (value: Buffer) => value.toString("hex");
const badCode = () => new HttpError({ status: 401, code: "UNAUTHORIZED", message: "The authenticator code is not valid." });

/** Pure decision, exported for tests. */
export function decideMfaState(enrolled: boolean, sessionValid: boolean): MfaState {
  if (!enrolled) return "setup_required";
  return sessionValid ? "verified" : "required";
}

export async function principalMfaState(userId: string, sessionId: string | undefined, token: string | null): Promise<MfaState> {
  const tokenKey = token && token.length <= 128 ? hex(sha256(token)) : null;
  const [row] = (await sqlClient`
    select (m.confirmed_at is not null) as enrolled,
      exists (
        select 1 from platform.principal_mfa_sessions s
        where ${tokenKey}::text is not null and s.token_hash = decode(${tokenKey ?? ""}, 'hex') and s.user_id = ${userId}
          and s.auth_session_id = ${sessionId ?? ""} and s.revoked_at is null and s.expires_at > now()
      ) as session_valid
    from (select 1) one left join platform.principal_mfa m on m.user_id = ${userId}
  `) as Array<{ enrolled: boolean | null; session_valid: boolean }>;
  return decideMfaState(row?.enrolled === true, row?.session_valid === true);
}

/** Starts (or restarts, while unconfirmed) enrolment for the user of this application session. Secret returned once. */
export async function startMfaEnrolment(authToken: string | undefined, account: string) {
  if (!authToken) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Platform administrator access is required." });
  try {
    const [row] = (await sqlClient`select encode(platform.mfa_begin(${authToken}), 'hex') as secret`) as Array<{ secret: string }>;
    const secret = Buffer.from(row!.secret, "hex"); // the function returns a value or raises
    return { otpauthUri: otpauthUri(secret, PLATFORM_MFA.issuer, account), secret: base32Encode(secret) };
  } catch (error) {
    return mapPlatformSqlError(error);
  }
}

/** Verifies a code in the database and opens a step-up session bound to this application session. */
export async function verifyMfa(authToken: string | undefined, code: string) {
  if (!authToken) throw badCode();
  const token = randomBytes(BREAK_GLASS.tokenBytes).toString("base64url");
  let expires: string | Date | null;
  try {
    const [row] = (await sqlClient`
      select platform.mfa_verify(${authToken}, ${code}, decode(${hex(sha256(token))}, 'hex'), ${PLATFORM_MFA.sessionHours},
        ${BREAK_GLASS.attemptWindowMinutes}, ${BREAK_GLASS.maxFailuresPerAccount}) as expires_at
    `) as Array<{ expires_at: string | Date | null }>;
    expires = row?.expires_at ?? null;
  } catch (error) {
    return mapPlatformSqlError(error);
  }
  if (!expires) throw badCode();
  return { token, expiresAt: new Date(expires) };
}

/** Step-up re-check for the supreme admin: a fresh code, verified and consumed in the database. */
export async function verifyOperatorStepUp(admin: PlatformAdmin, code: string): Promise<void> {
  try {
    await sqlClient.transaction([...actorStatements(admin), sqlClient`select platform.operator_step_up(${code})`]);
  } catch (error) {
    mapPlatformSqlError(error);
  }
}
