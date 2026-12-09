import { createHash } from "node:crypto";
import {
  adoptSimulation, getSimulation, listSimulations, listSimulationsSchema, simulateStructure,
  simulateStructureSchema, simulationActionSchema, SIMULATION_STATES, submitSimulation,
} from "@/server/payroll/simulator";
import { checkIdempotency, requireAccess, storeIdempotency } from "@/server/platform/access";
import { fail, HttpError, ok, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

const self = (id: string) => `/api/v1/payroll/structure-simulations/${id}`;

/** GET: paged list of salary structure simulations (payroll.read, compensation sensitivity). */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = new URL(request.url).searchParams;
    const stateParam = params.get("state");
    const parsed = listSimulationsSchema.safeParse({
      state: stateParam && (SIMULATION_STATES as readonly string[]).includes(stateParam) ? stateParam : null,
      page: params.has("page") ? Number(params.get("page")) : undefined,
      pageSize: params.has("pageSize") ? Number(params.get("pageSize")) : undefined,
    });
    if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The list filters are invalid." });
    const result = await listSimulations(access, parsed.data);
    return ok({ type: "salary_structure_simulations", id: "list", version: 1, attributes: { ...result, page: parsed.data.page, pageSize: parsed.data.pageSize }, requestId, self: "/api/v1/payroll/structure-simulations" });
  } catch (error) {
    return fail(error, requestId);
  }
}

/**
 * POST: gross-to-net what-if of a proposed structure (`action` omitted or "simulate"), or a state change
 * (`action` "submit" | "adopt"). Accepts Idempotency-Key; a replay returns the stored simulation.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const raw: unknown = await request.json().catch(() => null);
    const action = raw && typeof raw === "object" && "action" in raw ? (raw as { action?: unknown }).action : undefined;
    const key = request.headers.get("idempotency-key");
    const fingerprint = createHash("sha256").update(JSON.stringify(raw)).digest("hex");
    const operation = `payroll.structure_simulation:${typeof action === "string" ? action : "simulate"}`;
    if (key) {
      const prior = await checkIdempotency(access, operation, key, fingerprint);
      if (prior.outcome === "conflict") throw new HttpError({ status: 409, code: "IDEMPOTENCY_CONFLICT", message: "This Idempotency-Key was already used with a different payload." });
      if (prior.outcome === "replay" && prior.responseLocator) {
        const item = await getSimulation(access, prior.responseLocator.split("/").pop() ?? "");
        return ok({ type: "salary_structure_simulation", id: item.id, version: 1, attributes: item, requestId, self: self(item.id) });
      }
    }
    let item: Awaited<ReturnType<typeof simulateStructure>>;
    if (action === "submit" || action === "adopt") {
      const parsed = simulationActionSchema.safeParse(raw);
      if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "A simulation reference is required.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
      item = action === "submit" ? await submitSimulation(access, parsed.data, requestId) : await adoptSimulation(access, parsed.data, requestId);
    } else {
      const parsed = simulateStructureSchema.safeParse(raw);
      if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The proposed structure is invalid.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
      item = await simulateStructure(access, parsed.data, requestId);
    }
    if (key) await storeIdempotency(access, operation, key, fingerprint, 200, self(item.id));
    return ok({ type: "salary_structure_simulation", id: item.id, version: 1, attributes: item, requestId, self: self(item.id) });
  } catch (error) {
    return fail(error, requestId);
  }
}
