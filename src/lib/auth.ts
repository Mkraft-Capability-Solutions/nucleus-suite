import { networkInterfaces } from "node:os";
import { databaseConfigured, db, sqlClient } from "@/lib/db";
import { schema } from "@/lib/db/schema";
import { readRuntimeConfiguration } from "@/lib/runtime-config";
import {
  bootstrapInitialTenant,
  initialAdminSignupAvailable,
} from "@/server/identity/provision";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";

const configuration = readRuntimeConfiguration();
const baseUrl = configuration.appUrl;
const allowInitialAdminSignup =
  databaseConfigured && process.env.ALLOW_INITIAL_ADMIN_SIGNUP === "true";
const setupSecret = "mkraft-unconfigured-build-secret-not-valid-for-deployment";
// Local dev origins plus any custom origin supplied via env.
// `BETTER_AUTH_URL` is the public base URL used by the frontend.
// `BETTER_AUTH_TRUSTED_ORIGINS` (comma‑separated) allows production overrides.
/** Development ports: the dev server (PORT, default 9000), the legacy 3000 and the local production check 3100. */
const DEV_PORTS = [...new Set([process.env.PORT ?? "9000", "9000", "3000", "3100"])];
/** This machine's own LAN addresses, so http://<lan-ip>:<port> works in development (never in production). */
const lanHosts = Object.values(networkInterfaces())
  .flat()
  .filter((net) => net !== undefined && net.family === "IPv4" && !net.internal)
  .map((net) => net!.address);
const localDevelopmentOrigins = process.env.NODE_ENV === "production"
  ? []
  : ["localhost", "127.0.0.1", ...lanHosts].flatMap((host) => DEV_PORTS.map((port) => `http://${host}:${port}`));

export const auth = betterAuth({
  appName: "MKraft HRMS",
  baseURL: baseUrl ?? (databaseConfigured ? undefined : "http://localhost:3000"),
  secret:
    configuration.authSecret ??
    (databaseConfigured ? undefined : setupSecret),
  database: drizzleAdapter(db, {
    provider: "pg",
    schema,
  }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: !allowInitialAdminSignup,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    autoSignIn: true,
    resetPasswordTokenExpiresIn: 15 * 60,
    revokeSessionsOnPasswordReset: true,
    onPasswordReset: async ({ user }, request) => {
      await sqlClient`
        insert into auth_security_events (
          actor_user_id, target_user_id, event_type, ip_address, user_agent
        ) values (
          ${user.id}, ${user.id}, 'password_reset',
          ${request?.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null},
          ${request?.headers.get("user-agent") ?? null}
        )
      `;
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          if (!allowInitialAdminSignup || !(await initialAdminSignupAvailable())) return false;
          return { data: { ...user, email: user.email.trim().toLowerCase() } };
        },
        after: async (user) => {
          await bootstrapInitialTenant({ id: user.id, name: user.name, email: user.email });
        },
      },
    },
  },
  session: {
    expiresIn: Number(process.env.AUTH_COOKIE_MAX_AGE || 604800),
    updateAge: Math.min(86400, Math.floor(Number(process.env.AUTH_COOKIE_MAX_AGE || 604800) / 2)),
    deferSessionRefresh: true,
    // Signed session snapshot in a cookie, so getSession (called by every API request) skips the database for
    // this many seconds. Sign-out clears it at once; a revocation from another device applies within the window.
    cookieCache: {
      enabled: Number(process.env.AUTH_SESSION_CACHE_SECONDS ?? 120) > 0,
      maxAge: Number(process.env.AUTH_SESSION_CACHE_SECONDS ?? 120),
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: {
      // The limiter only resets a bucket after a full quiet window, so a busy signed-in user (one session read
      // per page load) would hit 429 and be bounced. Session reads are served from the signed cookie cache and
      // reveal nothing without a valid cookie; the credential endpoints below stay strictly limited.
      "/get-session": false,
      "/sign-in/email": { window: 60, max: 8 },
      "/sign-up/email": { window: 60 * 10, max: 5 },
      "/request-password-reset": { window: 60 * 10, max: 3 },
      "/reset-password": { window: 60 * 10, max: 5 },
    },
  },
  trustedOrigins: [
    // Base URL (if set) – typical production deployment.
    ...(baseUrl ? [baseUrl] : []),
    // Explicit env override for production (comma‑separated list).
    ...(process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",")
      .map(o => o.trim())
      .filter(Boolean) ?? []),
    // Fallback to the Better‑Auth public URL defined in .env.local.
    ...(process.env.BETTER_AUTH_URL ? [process.env.BETTER_AUTH_URL] : []),
    // Development origins (only when not in production).
    ...localDevelopmentOrigins,
    // Additional trusted origins from the legacy variable (kept for backward compatibility).
    ...(process.env.ADDITIONAL_TRUSTED_ORIGINS?.split(",").map(o => o.trim()).filter(Boolean) ?? []),
  ],

  advanced: {
    cookiePrefix: "mkraft",
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: process.env.AUTH_COOKIE_SAME_SITE === "strict" ? "strict" : "lax",
    },
    useSecureCookies: baseUrl?.startsWith("https://") ?? false,
    database: {
      generateId: () => crypto.randomUUID(),
    },
  },
  plugins: [nextCookies()],
});

