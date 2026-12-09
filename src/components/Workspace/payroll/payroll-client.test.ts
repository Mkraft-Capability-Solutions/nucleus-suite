import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const getJson = vi.fn(() => new Promise(() => undefined));
vi.mock("@/lib/client-api", () => ({ getJson, invalidateGetRequest: vi.fn() }));
vi.mock("@/lib/http/use-api-refresh", () => ({ useApiRefresh: vi.fn() }));

const { useResource } = await import("./payroll-client");

function Probe({ allowed }: { allowed: boolean | null }) {
  const { state } = useResource<unknown>("/api/v1/payroll-runs?pageSize=50", allowed);
  return createElement("output", null, state.status === "error" ? `error:${String(state.code)}` : state.status);
}

describe("payroll useResource permission gate", () => {
  it("shows the no-access state when the member may not read payroll", () => {
    expect(renderToStaticMarkup(createElement(Probe, { allowed: false }))).toBe("<output>error:403</output>");
  });

  it("stays loading while the member's permissions are still unknown", () => {
    expect(renderToStaticMarkup(createElement(Probe, { allowed: null }))).toBe("<output>loading</output>");
  });

  it("starts loading when allowed", () => {
    expect(renderToStaticMarkup(createElement(Probe, { allowed: true }))).toBe("<output>loading</output>");
  });
});
