import { describe, expect, it } from "vitest";
import {
  buildCleanSearchParams,
  resolveSafeRedirect,
  withTenantQuery,
} from "./urlQuery.ts";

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

describe("tenant URL query helpers", () => {
  it("attaches and preserves tenant query parameter", () => {
    expect(withTenantQuery("/admin/users", "acme")).toBe(
      "/admin/users?tenant=acme",
    );
    expect(withTenantQuery("/admin/users?page=2", "acme")).toBe(
      "/admin/users?page=2&tenant=acme",
    );
    const current = new URLSearchParams("tenant=acme&page=2");
    const next = buildCleanSearchParams(
      { username: "alice", page: 1 },
      { page: 1 },
      current,
    );
    expect(next.toString()).toBe("tenant=acme&username=alice");
  });
});
