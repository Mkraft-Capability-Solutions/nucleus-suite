import { describe, expect, it } from "vitest";
import { userErrorMessage } from "./user-message";

const withStatus = (status: number) => Object.assign(new Error("raw server text"), { status });

describe("userErrorMessage", () => {
  it.each([
    [400, "Some details aren't valid"],
    [422, "Some details aren't valid"],
    [401, "Your session has ended"],
    [403, "You don't have access"],
    [404, "no longer exists"],
    [409, "Someone else changed"],
    [413, "too large"],
    [429, "Too many requests"],
    [500, "busy or under maintenance"],
    [503, "busy or under maintenance"],
    [418, "Something went wrong"],
  ])("maps status %i", (status, text) => {
    expect(userErrorMessage(withStatus(status), "en")).toContain(text);
  });

  it("reads statusCode and HTTP_<n> codes", () => {
    expect(userErrorMessage({ statusCode: 404 }, "en")).toContain("no longer exists");
    expect(userErrorMessage({ code: "HTTP_403" }, "en")).toContain("You don't have access");
  });

  it("maps fetch TypeError to network", () => {
    expect(userErrorMessage(new TypeError("Failed to fetch"), "en")).toContain("can't reach the server");
  });

  it("never leaks raw text or numbers", () => {
    const text = userErrorMessage(withStatus(500), "en");
    expect(text).not.toContain("raw server text");
    expect(text).not.toMatch(/\d{3}/);
    expect(userErrorMessage("boom", "en")).toContain("Something went wrong");
  });
});
