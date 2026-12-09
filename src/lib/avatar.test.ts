import { describe, expect, it } from "vitest";
import { avatarDataUri, avatarInitials, personPhoto } from "./avatar";

describe("avatarInitials", () => {
  it("uses first and last initials", () => {
    expect(avatarInitials("Asha Verma")).toBe("AV");
  });
  it("uses one letter for single names and ? for empty input", () => {
    expect(avatarInitials("Asha")).toBe("A");
    expect(avatarInitials("")).toBe("?");
    expect(avatarInitials(undefined)).toBe("?");
  });
});

describe("avatarDataUri", () => {
  it("returns an offline SVG data URI, never an external URL", () => {
    const uri = avatarDataUri("Asha Verma");
    expect(uri.startsWith("data:image/svg+xml")).toBe(true);
    expect(uri).not.toContain("ui-avatars");
  });
});

describe("personPhoto", () => {
  it("keeps a real photo and drops empty values and site artwork", () => {
    expect(personPhoto("https://cdn.example.test/p/1.jpg")).toBe("https://cdn.example.test/p/1.jpg");
    expect(personPhoto("/images/logo-sqr.png")).toBeNull();
    expect(personPhoto("")).toBeNull();
    expect(personPhoto(undefined)).toBeNull();
  });
});
