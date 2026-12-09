import { z } from "zod";
import { nucleusActionsFor } from "@/lib/ai/nucleus-catalog";
import { personaFor } from "@/server/ai/nucleus/persona";
import { buildLiveSetup, liveModel, liveSocketUrl, mintEphemeralToken } from "@/server/ai/nucleus/session";
import { startRun } from "@/server/ai/service";
import { enforce, requireAccess } from "@/server/platform/access";
import { fail, ok, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

const bodySchema = z
  .object({
    /** Interface language for the greeting (the reply language still follows the person). */
    locale: z.string().trim().max(12).optional(),
    /** A pre-warmed session minted ahead of "Hey Nucleus": no run is opened until the session is used. */
    prewarm: z.boolean().optional(),
  })
  .default({});

/**
 * POST /api/v1/ai/nucleus/session
 *
 * Opens a Nucleus AI voice session: resolves what this caller may see and do,
 * binds that into a single-use Gemini token, and hands the browser the token
 * plus the exact setup message it must echo. The API key stays here.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    enforce(access.context, "employee.read", { tenantId: access.tenantId });

    const parsed = bodySchema.safeParse(await request.json().catch(() => ({})));
    const body = parsed.success ? parsed.data : {};

    // The run anchors the transcript. A reader-only caller cannot open one, and
    // that must not cost them the conversation — the session proceeds with no
    // stored transcript and the response says so, rather than failing. It is
    // opened in parallel with the token so it adds no latency, and not at all
    // for a pre-warmed session (POST /api/v1/ai/nucleus/run opens it on use).
    const run = body.prewarm
      ? Promise.resolve<string | null>(null)
      : startRun(access, { workflowCode: "nucleus-live" }).then((created) => created.id, () => null);

    const today = new Date().toISOString().slice(0, 10);
    const persona = await personaFor(access);
    const setup = buildLiveSetup(access, {
      today,
      tenantId: access.tenantId,
      roles: access.context.roles,
      employeeId: access.context.employeeId ?? null,
      personName: persona.greetingName,
      locale: body.locale ?? null,
    });
    const [minted, runId] = await Promise.all([mintEphemeralToken(setup), run]);

    return ok({
      type: "nucleus-session",
      id: minted.token.slice(-12),
      version: 1,
      attributes: {
        token: minted.token,
        socketUrl: liveSocketUrl(minted.token),
        model: liveModel(),
        setup,
        runId,
        transcriptRecorded: runId !== null,
        expiresAt: minted.expiresAt,
        greetingName: persona.greetingName,
        actions: nucleusActionsFor(access.context.permissions).map((action) => ({
          name: action.name,
          summary: action.summary,
          method: action.operation.method,
          path: action.operation.path,
        })),
      },
      requestId,
      self: "/api/v1/ai/nucleus/session",
    });
  } catch (error) {
    return fail(error, requestId);
  }
}
