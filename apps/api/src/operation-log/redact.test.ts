import { describe, expect, it } from "vitest";
import { redactPayload } from "./redact.ts";

describe("redactPayload", () => {
  it("redacts built-in sensitive fields recursively without mutating input", () => {
    const input = {
      username: "alice",
      password: "secret-password",
      nested: {
        temporaryPassword: "Temp#1234",
        token: "abc",
        keep: "visible",
      },
      items: [{ secretKey: "k1", label: "ok" }],
    };

    const sanitized = redactPayload(input);
    expect(sanitized).toEqual({
      username: "alice",
      password: "******",
      nested: {
        temporaryPassword: "******",
        token: "******",
        keep: "visible",
      },
      items: [{ secretKey: "******", label: "ok" }],
    });
    expect(input.password).toBe("secret-password");
  });

  it("merges route-specific redact keys case-insensitively and skips binary buffers", () => {
    expect(
      redactPayload({ email: "a@b.com", customField: "private" }, [
        "CustomField",
      ]),
    ).toEqual({
      email: "a@b.com",
      customField: "******",
    });

    expect(redactPayload(Buffer.from("binary-data"))).toBeNull();
    expect(redactPayload(undefined)).toBeNull();
  });

  it("caps oversized arrays, key counts, and total serialized JSON size", () => {
    const largeArray = Array.from({ length: 80 }, (_, i) => i);
    const cappedArray = redactPayload(largeArray) as unknown[];
    expect(cappedArray).toHaveLength(51);
    expect(cappedArray[50]).toBe("[TRUNCATED 30 ITEMS]");

    const hugeObject: Record<string, string> = {};
    for (let i = 0; i < 40; i += 1) {
      hugeObject[`k${i}`] = "x".repeat(600);
    }
    expect(redactPayload(hugeObject)).toEqual({
      _truncated: true,
      maxBytes: 16 * 1024,
    });
  });
});
