import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

vi.mock("server-only", () => ({}));
const runNucleusTool = vi.fn();
vi.mock("@/server/ai/nucleus/analysis", () => ({ runNucleusTool: (...args: unknown[]) => runNucleusTool(...args) }));

const { buildChatInstruction, chatToolNames, runChat } = await import("@/server/ai/nucleus/chat");
const { buildLiveSetup, buildSystemInstruction } = await import("@/server/ai/nucleus/session");
const { OUT_OF_SCOPE_TEXT } = await import("@/lib/ai/nucleus-tools");
const { locales } = await import("@/locales");

const access: Access = {
  tenantId: "tenant-1",
  context: { actorUserId: "user-1", membershipId: "m-1", tenantId: "tenant-1", employeeId: "employee-1", permissions: ["employee.read"], roles: ["hr-manager"] },
};
const FACTS = { today: "2026-11-24", tenantId: "tenant-1", roles: ["hr-manager"], employeeId: "employee-1" };
const OWNER_REQUEST = "I want some resources with passports who are willing to go for a short-term project in the US, New York";

function modelReplies(...turns: unknown[][]) {
  const queue = [...turns];
  return vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: queue.shift() ?? [] } }] }), { status: 200 }));
}

describe("text chat instruction", () => {
  it("adapts to tone in any language and always replies in the person's language", () => {
    const text = buildChatInstruction(access, {}, "2026-11-24");
    expect(text).toContain("TONE AND URGENCY");
    expect(text).toMatch(/frustrated, anxious, urgent, happy or neutral/);
    expect(text).toContain("Always reply in the language the person used");
  });

  it("passes the tone hint only when the message is not neutral", () => {
    expect(buildChatInstruction(access, {}, "2026-11-24", { tone: "urgent" })).toContain("Tone hint for the latest message (an automatic guess; confirm from the words): urgent.");
    expect(buildChatInstruction(access, {}, "2026-11-24", { tone: "neutral" })).not.toContain("Tone hint");
  });

  it("greets by first name in the interface language and never opens with the refusal", () => {
    expect(buildChatInstruction(access, {}, "2026-11-24", { personName: "Asha" })).toContain('"Hi Asha, what can I do for you?"');
    const hindi = buildChatInstruction(access, { locale: "hi" }, "2026-11-24", { personName: "Asha" });
    expect(hindi).toContain(locales.hi.assistant.volt_greeting_named.replace("{name}", "Asha"));
    expect(buildChatInstruction(access, {}, "2026-11-24")).toContain('"Hi, what can I do for you?"');
    expect(buildChatInstruction(access, {}, "2026-11-24")).toContain("never use it as a greeting");
  });

  it("treats mobility and staffing requests as in scope, with the owner's sentence as the example", () => {
    const text = buildChatInstruction(access, {}, "2026-11-24");
    expect(text).toContain(OWNER_REQUEST);
    expect(text).toMatch(/deputation, secondment and relocation, visas, passports and work permits/);
    expect(text).toContain("Never claim a visa was applied for.");
  });

  it("lists capabilities generated from the registered tools", () => {
    const text = buildChatInstruction(access, {}, "2026-11-24");
    expect(text).toContain(locales.en.assistant.volt_cap_mobility);
    expect(chatToolNames(access)).toEqual(expect.arrayContaining(["visa_list", "passport_holders", "expatriate_summary", "open_screen", "fill_form"]));
  });
});

describe("live voice instruction", () => {
  it("carries the same tone, greeting and scope rules as the text chat", () => {
    const text = buildSystemInstruction({ ...FACTS, actionNames: [], personName: "Asha", locale: "en-IN" });
    expect(text).toContain("TONE AND URGENCY");
    expect(text).toContain('"Hi Asha, what can I do for you?"');
    expect(text).toContain("[session-start]");
    expect(text).toContain(OWNER_REQUEST);
    expect(text).toContain("the session then closes");
  });

  it("falls back to the neutral greeting when no name is known", () => {
    expect(buildSystemInstruction({ ...FACTS, actionNames: [] })).toContain('"Hi, what can I do for you?"');
  });

  it("declares the new read tools for voice and lists them as capabilities", () => {
    const setup = buildLiveSetup(access, { ...FACTS, personName: "Asha", locale: "en" }) as { tools: Array<{ functionDeclarations: Array<{ name: string }> }>; systemInstruction: { parts: Array<{ text: string }> } };
    const names = setup.tools[0].functionDeclarations.map((d) => d.name);
    expect(names).toEqual(expect.arrayContaining(["expatriate_summary", "visa_list", "passport_holders"]));
    expect(setup.systemInstruction.parts[0].text).toContain(locales.en.assistant.volt_cap_mobility);
  });
});

describe("pre-model scope guard and capability answer", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_API_KEY", "test-key");
    runNucleusTool.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it("sends the owner's mobility request to the model with the passport tool available", async () => {
    runNucleusTool.mockResolvedValue({ available: true, total: 2, table: { title: "t", columns: [], rows: [], total: 2, shown: 2, origin: "o" } });
    const fetcher = modelReplies([{ functionCall: { name: "passport_holders", args: { validBeyond: "2027-01-31" } } }], [{ text: "Two people have a valid passport." }]);
    const reply = await runChat(access, { message: OWNER_REQUEST, history: [], context: {} }, { fetcher: fetcher as unknown as typeof fetch });
    expect(reply.model).not.toBe("scope-guard");
    expect(reply.answer).not.toContain(OUT_OF_SCOPE_TEXT);
    expect(runNucleusTool).toHaveBeenCalledWith(access, "passport_holders", { validBeyond: "2027-01-31" }, undefined);
    const body = JSON.parse(String((fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as { tools: Array<{ functionDeclarations: Array<{ name: string }> }> };
    expect(body.tools[0].functionDeclarations.map((d) => d.name)).toContain("passport_holders");
  });

  it("refuses a clearly off-topic request in the interface language without a model call", async () => {
    const fetcher = modelReplies();
    const reply = await runChat(access, { message: "Give me a recipe for biryani", history: [], context: { locale: "hi" } }, { fetcher: fetcher as unknown as typeof fetch });
    expect(reply).toMatchObject({ model: "scope-guard", answer: locales.hi.assistant.volt_out_of_scope });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("answers 'what can you do' from the registered tools, localized, without a model call", async () => {
    const fetcher = modelReplies();
    const reply = await runChat(access, { message: "आप क्या कर सकते हैं?", history: [], context: { locale: "hi" } }, { fetcher: fetcher as unknown as typeof fetch });
    expect(reply.model).toBe("capabilities");
    expect(reply.answer).toContain(locales.hi.assistant.volt_cap_mobility);
    expect(reply.answer).not.toContain(locales.hi.assistant.volt_cap_action_apply_leave); // employee.read only: no leave action
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("drafts a travel request for confirmation instead of claiming a visa application", async () => {
    const withTravel: Access = { ...access, context: { ...access.context, permissions: ["employee.read", "workforce.travel.write"] } };
    const args = { employeeId: "11111111-1111-4111-8111-111111111111", requestType: "business_travel", purpose: "Short-term client project; visa to be arranged", origin: "Pune, IN", destination: "New York, US", startDate: "2027-01-04", endDate: "2027-01-29", transport: "air", estimatedCostMinor: "25000000", advanceMinor: "0", contactPhone: "+910000000000" };
    const fetcher = modelReplies([{ functionCall: { name: "raise_travel_request", args } }], [{ text: "A travel request draft is ready for you to confirm." }]);
    const reply = await runChat(withTravel, { message: "Apply for visas for Asha for the New York project", history: [], context: {} }, { fetcher: fetcher as unknown as typeof fetch });
    expect(reply.draft).toEqual({ action: "raise_travel_request", args });
  });
});
