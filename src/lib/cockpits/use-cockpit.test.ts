import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/http/use-api-refresh", () => ({ useApiRefresh: vi.fn() }));

const { useCockpit } = await import("./use-cockpit");

function Probe({ enabled }: { enabled?: boolean }) {
  const { state } = useCockpit<unknown>("employee-home", { enabled });
  return createElement("output", null, state.status === "error" ? `error:${String(state.forbidden)}` : state.status);
}

describe("useCockpit", () => {
  it("shows the forbidden state, without a request, when the member may not open the cockpit", () => {
    expect(renderToStaticMarkup(createElement(Probe, { enabled: false }))).toBe("<output>error:true</output>");
  });

  it("starts in the loading state when the cockpit is allowed", () => {
    expect(renderToStaticMarkup(createElement(Probe, {}))).toBe("<output>loading</output>");
  });
});
