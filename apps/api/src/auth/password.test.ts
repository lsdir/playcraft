import { describe, expect, it } from "vitest";
import {
  generateRandomPassword,
  hashPassword,
  verifyPassword,
} from "./password.ts";

describe("password hashing and generation", () => {
  it("hashes passwords with unique salts and verifies correctly", async () => {
    const hashA = await hashPassword("secret123");
    const hashB = await hashPassword("secret123");

    expect(hashA).not.toBe(hashB);
    expect(await verifyPassword("secret123", hashA)).toBe(true);
    expect(await verifyPassword("secret123", hashB)).toBe(true);
    expect(await verifyPassword("wrong-pass", hashA)).toBe(false);
  });

  it("rejects malformed stored hashes", async () => {
    expect(await verifyPassword("secret123", "not-a-valid-hash")).toBe(false);
    expect(await verifyPassword("secret123", "scrypt:onlytwo")).toBe(false);
  });

  it("generates random temporary passwords with mixed character classes", () => {
    const pwdA = generateRandomPassword();
    const pwdB = generateRandomPassword();

    expect(pwdA).toHaveLength(12);
    expect(pwdA).toMatch(/[A-Z]/);
    expect(pwdA).toMatch(/[a-z]/);
    expect(pwdA).toMatch(/[0-9]/);
    expect(pwdA).not.toBe(pwdB);
  });
});
