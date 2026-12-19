import { createHash, randomBytes } from "node:crypto";
import type { CookieSerializeOptions } from "@fastify/cookie";

export const SESSION_COOKIE_NAME = "pc_session";

const TOKEN_BYTES = 32;

export function generateSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function buildSessionCookieOptions(
  expiresAt: Date,
  isProduction: boolean,
): CookieSerializeOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isProduction,
    expires: expiresAt,
  };
}

export function buildClearCookieOptions(
  isProduction: boolean,
): CookieSerializeOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isProduction,
    expires: new Date(0),
  };
}
