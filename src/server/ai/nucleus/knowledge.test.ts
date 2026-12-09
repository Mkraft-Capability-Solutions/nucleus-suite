import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

vi.mock("server-only", () => ({}));
const tenantTx = vi.fn();
vi.mock("@/server/platform/access", () => ({ tenantTx: (...args: unknown[]) => tenantTx(...args) }));
vi.mock("@/lib/db", () => ({ sqlClient: (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }) }));

const { classifyScope, searchKnowledge, searchKnowledgeTool, OUT_OF_SCOPE_REPLY } = await import("@/server/ai/nucleus/knowledge");

const access: Access = { tenantId: "tenant-a", context: { actorUserId: "u", membershipId: "m", tenantId: "tenant-a", employeeId: "e", permissions: [], roles: ["employee"] } };

describe("scope guard", () => {
  it("refuses off-topic and personal questions without a model call", () => {
    for (const q of ["What's the weather in Pune?", "Who created you and who is your father?", "Write python code to sort a list", "Who won the cricket match?"]) expect(classifyScope(q)).toBe("out");
  });
  it("keeps HR, payroll and workforce questions in scope", () => {
    for (const q of ["What is my leave balance?", "Show the loan ledger", "Apply casual leave tomorrow", "Explain the guarantor lock", "hi"]) expect(classifyScope(q)).toBe("in");
  });
  it("leaves unclear messages to retrieval", () => expect(classifyScope("Rahul Gaikwad")).toBe("unsure"));
  it("uses the exact refusal text", () => expect(OUT_OF_SCOPE_REPLY).toMatch(/^I am the Nucleus Suite Assistant, dedicated exclusively/));
});

describe("knowledge retrieval", () => {
  beforeEach(() => tenantTx.mockReset());

  it("pre-filters by platform-or-own tenant and the caller's roles in SQL", async () => {
    tenantTx.mockResolvedValue([[]]);
    await searchKnowledge(access, "loan ceiling", { embedding: null });
    const [statement] = tenantTx.mock.calls[0][1] as Array<{ text: string; values: unknown[] }>;
    expect(statement.text).toContain("k.tenant_id is null or k.tenant_id = ?::uuid");
    expect(statement.text).toContain("k.allowed_roles && ?::text[]");
    expect(statement.values).toContain("tenant-a");
    expect(statement.values).toContainEqual(["*", "employee"]);
  });

  it("fuses vector and keyword ranks when an embedding is available", async () => {
    tenantTx.mockResolvedValue([[]]);
    await searchKnowledge(access, "loan ceiling", { embedding: new Array(768).fill(0.01) });
    const [statement] = tenantTx.mock.calls[0][1] as Array<{ text: string }>;
    expect(statement.text).toContain("<=>");
    expect(statement.text).toContain("websearch_to_tsquery");
    expect(statement.text).toMatch(/1\.0 \/ \(\? \+ sem\.r\)/);
  });

  it("says when the knowledge base is not provisioned instead of failing", async () => {
    tenantTx.mockRejectedValueOnce(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
    const outcome = await searchKnowledgeTool(access, { query: "loan ceiling" });
    expect(outcome).toMatchObject({ available: false, results: [] });
  });

  it("tells the model not to improvise when nothing matches", async () => {
    tenantTx.mockResolvedValue([[]]);
    vi.stubEnv("GOOGLE_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    await expect(searchKnowledgeTool(access, { query: "unknown rule" })).resolves.toMatchObject({ available: true, results: [], message: expect.stringContaining("Do not answer from general knowledge") });
    vi.unstubAllEnvs();
  });
});
