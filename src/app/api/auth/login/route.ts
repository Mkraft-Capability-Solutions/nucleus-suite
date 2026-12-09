import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { databaseConfigured, sqlClient } from "@/lib/db";
import { DEFAULT_CONSOLE, resolvePersona } from "@/lib/personas";
import { readRuntimeConfiguration } from "@/lib/runtime-config";
import { ACTIVE_TENANT_COOKIE, LAST_TENANT_COOKIE, lastTenantCookieOptions, lastTenantFor, lastTenantValue } from "@/server/identity/active-tenant";
import { VIEW_AS_COOKIE } from "@/server/identity/view-as";
import { composeRoleLabels, platformRoleRefs } from "@/server/identity/role-labels";
import { isPlatformAdmin } from "@/server/platform-admin/access";
import { landingConsole } from "@/lib/cockpit-catalog";
import { isFullAccessRole } from "@/server/identity/full-access";

export const dynamic = "force-dynamic";

type MembershipRow = {
  membership_id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_slug: string;
  employee_id: string | null;
  employee_code: string | null;
  designation: string | null;
  department: string | null;
  role_codes: string[] | null;
  role_details: Array<{ code: string; name: string }> | null;
  permission_keys: string[] | null;
};

const json = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Sign-in refusal as RFC 9457 Problem Details with a stable `code`. The client shows a localized, actionable message
 * for the code; the status number is never shown to the user.
 */
type LoginProblemCode =
  | "SIGNIN_DISABLED"
  | "CROSS_ORIGIN"
  | "INVALID_REQUEST"
  | "SERVICE_UNAVAILABLE"
  | "ACCOUNT_INACTIVE"
  | "NO_ORGANISATION"
  | "WRONG_PASSWORD"
  | "UNKNOWN_EMAIL";

const problem = (status: number, code: LoginProblemCode, title: string) =>
  new NextResponse(JSON.stringify({ type: "about:blank", title, status, code }), {
    status,
    headers: { "Content-Type": "application/problem+json", "Cache-Control": "no-store" },
  });

/**
 * Password sign-in for the workspace.
 *
 * Creates a real Better Auth session (httpOnly cookie), picks the active organisation (the one in
 * the active-tenant cookie if the user belongs to it, otherwise their first membership) and returns
 * the profile the workspace UI needs. The persona comes from the member's roles in that
 * organisation, never from the email address.
 */
export async function POST(request: Request) {
  if (process.env.DEMO_AUTH_ENABLED === "false") {
    return problem(403, "SIGNIN_DISABLED", "Sign-in is disabled.");
  }
  const trustedOrigins = [
    new URL(request.url).origin,
    readRuntimeConfiguration().appUrl,
    ...(process.env.ADDITIONAL_TRUSTED_ORIGINS?.split(",").map((origin) => origin.trim()) ?? []),
  ];
  const origin = request.headers.get("origin");
  // Same-origin by host: a browser on http://<lan-ip>:9000 sends Origin http://<lan-ip>:9000 with Host <lan-ip>:9000,
  // while request.url and the configured app URL say localhost. A matching Host is the same site, not cross-origin.
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const sameHost = (() => {
    try {
      return origin !== null && host !== null && new URL(origin).host === host;
    } catch {
      return false;
    }
  })();
  if (origin && !sameHost && !trustedOrigins.includes(origin)) {
    return problem(403, "CROSS_ORIGIN", "Cross-origin sign-in is not allowed.");
  }
  const raw = await request.text();
  if (raw.length > 4096) return problem(413, "INVALID_REQUEST", "Payload too large.");
  let body: { email?: unknown; password?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return problem(400, "INVALID_REQUEST", "Invalid JSON request.");
  }
  if (typeof body?.email !== "string" || typeof body?.password !== "string" || body.password.length > 128 || body.email.length > 254) {
    return problem(400, "INVALID_REQUEST", "Email and password are required.");
  }
  if (!databaseConfigured) return problem(503, "SERVICE_UNAVAILABLE", "Service unavailable.");

  const email = body.email.trim().toLowerCase();
  let signIn: { headers: Headers; response: { user: { id: string; name: string; email: string; image?: string | null } } };
  try {
    signIn = (await auth.api.signInEmail({
      body: { email, password: body.password, rememberMe: true },
      headers: request.headers,
      returnHeaders: true,
    })) as typeof signIn;
  } catch {
    // Owner decision: say which field is wrong (unknown e-mail vs wrong password). This reveals whether an account
    // exists; the sign-in rate limit stays in force. The message text is localized by the client from the code.
    const known = (await sqlClient.query(`select 1 from "user" where lower(email) = $1 limit 1`, [email]).catch(() => [])) as unknown[];
    const code = known.length > 0 ? "WRONG_PASSWORD" : "UNKNOWN_EMAIL";
    return problem(401, code, "Sign-in failed");
  }
  const user = signIn.response.user;

  try {
    // Memberships are visible to their own user; roles and employee details only inside the tenant.
    const [, statusRows, membershipRows] = (await sqlClient.transaction([
      sqlClient`select set_config('app.user_id', ${user.id}, true)`,
      sqlClient`select status from "user" where id = ${user.id}`,
      sqlClient`
        select m.id as membership_id, t.id as tenant_id, t.name as tenant_name, t.slug as tenant_slug, m.employee_id
        from memberships m
        join tenants t on t.id = m.tenant_id and t.status = 'active'
        where m.user_id = ${user.id} and m.status = 'active'
        order by m.created_at asc, t.name asc
      `,
    ])) as [unknown, Array<{ status: string | null }>, MembershipRow[]];

    const status = statusRows[0]?.status ?? "active";
    const platformAdmin = await isPlatformAdmin(user);
    if (status !== "active" || (membershipRows.length === 0 && !platformAdmin)) {
      await auth.api.signOut({ headers: sessionHeaders(signIn.headers) }).catch(() => undefined);
      return status !== "active"
        ? problem(403, "ACCOUNT_INACTIVE", "This account is not active.")
        : problem(403, "NO_ORGANISATION", "This account is not a member of any active organisation.");
    }

    // Active organisation on sign-in: the one still active in this browser, else the one this user last worked in
    // (LAST_TENANT_COOKIE, outlives sign-out), else their earliest membership — never the newest or alphabetical first.
    // Each candidate is honoured only when it is one of the user's active memberships.
    const cookieHeader = request.headers.get("cookie");
    const preferred = [readCookie(cookieHeader, ACTIVE_TENANT_COOKIE), lastTenantFor(readCookie(cookieHeader, LAST_TENANT_COOKIE), user.id)];
    let membership = preferred.map((tenantId) => membershipRows.find((row) => tenantId && row.tenant_id === tenantId)).find(Boolean) ?? membershipRows[0] ?? null;
    if (membership) {
      const [, , , detailRows] = (await sqlClient.transaction([
        sqlClient`select set_config('app.user_id', ${user.id}, true)`,
        sqlClient`select set_config('app.tenant_id', ${membership.tenant_id}, true)`,
        sqlClient`select set_config('app.membership_id', ${membership.membership_id}, true)`,
        sqlClient`
          select e.employee_code, e.designation, e.department,
            coalesce(array_agg(distinct r.code) filter (where r.code is not null), '{}') as role_codes,
            coalesce(jsonb_agg(distinct jsonb_build_object('code', r.code, 'name', r.name)) filter (where r.code is not null), '[]'::jsonb) as role_details,
            coalesce(array_agg(distinct p.permission_key) filter (where p.permission_key is not null), '{}') as permission_keys
          from memberships m
          left join employees e on e.id = m.employee_id and e.tenant_id = m.tenant_id
          left join membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
            and mr.revoked_at is null and mr.valid_from <= now() and (mr.valid_to is null or mr.valid_to > now())
          left join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id and r.status = 'active'
          left join role_permissions rp on rp.role_id = r.id and rp.tenant_id = m.tenant_id
          left join permissions p on p.id = rp.permission_id and p.status = 'active'
          where m.id = ${membership.membership_id}
          group by m.id, e.id
        `,
      ])) as [unknown, unknown, unknown, Array<Partial<MembershipRow>>];
      membership = { ...membership, ...(detailRows[0] ?? {}) };
    }
    const persona = resolvePersona(membership?.role_codes ?? [], { platformAdmin, hasMembership: membership !== null });

    // The same landing rule as tenant/entitlements, so the boot prefetch never asks for a cockpit this member is refused.
    const roleCodes = membership?.role_codes ?? [];
    const { defaultConsole } = landingConsole(DEFAULT_CONSOLE[persona], membership?.permission_keys ?? [], roleCodes, roleCodes.some(isFullAccessRole));
    const labels = composeRoleLabels(platformAdmin ? await platformRoleRefs(user.id) : [], membership?.role_details ?? []);
    const response = json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: persona,
        roleCodes: membership?.role_codes ?? [],
        roleLabel: labels.roleLabel,
        roles: labels.roles,
        platformAdmin,
        employeeId: membership?.employee_code || membership?.employee_id || null,
        designation: membership?.designation || null,
        dept: membership?.department || null,
        tenantId: membership?.tenant_id ?? null,
        tenantName: membership?.tenant_name ?? null,
        tenantSlug: membership?.tenant_slug ?? null,
        defaultConsole,
        avatar: user.image || "/images/favicon_io/android-chrome-192x192.png",
      },
    });
    for (const cookie of signIn.headers.getSetCookie?.() ?? []) response.headers.append("set-cookie", cookie);
    if (membership) {
      response.cookies.set(ACTIVE_TENANT_COOKIE, membership.tenant_id, {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: 60 * 60 * 12,
      });
      response.cookies.set(LAST_TENANT_COOKIE, lastTenantValue(user.id, membership.tenant_id), lastTenantCookieOptions());
    }
    // A new sign-in always starts as the real user (demo "view as", migration 0078).
    response.cookies.set(VIEW_AS_COOKIE, "", { path: "/", maxAge: 0 });
    // UI hint only (the workspace restores its cached profile when present). Never an identity.
    response.cookies.set("nucleus_session", "1", { path: "/", httpOnly: false, sameSite: "lax", maxAge: 7 * 24 * 60 * 60 });
    return response;
  } catch (error) {
    console.error("Sign-in profile lookup failed:", (error as { code?: string })?.code ?? "UNKNOWN");
    return problem(503, "SERVICE_UNAVAILABLE", "Service unavailable.");
  }
}

function readCookie(header: string | null, name: string) {
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

/** Request headers carrying the just-issued session cookie, to revoke it. */
function sessionHeaders(responseHeaders: Headers) {
  const cookies = (responseHeaders.getSetCookie?.() ?? []).map((cookie) => cookie.split(";")[0]).join("; ");
  return new Headers({ cookie: cookies });
}
