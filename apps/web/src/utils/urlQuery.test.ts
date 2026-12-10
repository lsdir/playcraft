import { describe, expect, it } from "vitest";
import { resolveSafeRedirect } from "./urlQuery.ts";

describe("resolveSafeRedirect", () => {
  it("allows internal paths and rejects protocol-relative, backslash, and control-char URLs", () => {
    expect(resolveSafeRedirect({ from: "/admin/users?page=2" })).toBe(
      "/admin/users?page=2",
    );
    expect(resolveSafeRedirect({ from: "//evil.com" })).toBe("/");
    expect(resolveSafeRedirect({ from: "/\\evil.com" })).toBe("/");
    expect(resolveSafeRedirect({ from: "/\t/evil.com" })).toBe("/");
    expect(resolveSafeRedirect({ from: "https://evil.com" })).toBe("/");
    expect(resolveSafeRedirect({ from: "/login" })).toBe("/");
  });
});
