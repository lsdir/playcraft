import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  OAUTH_ACCESS_TOKEN_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
} from "@pc/shared";
import { AppError } from "../errors.ts";

const TOKEN_RANDOM_BYTES = 32;
const BEARER_OAUTH_ACCESS_RE = /^Bearer\s+(pc_oat_[A-Za-z0-9_-]{32,128})$/;
const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9_-]{43,128}$/;

export function hashOAuthToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function generateOAuthCode(): { code: string; codeHash: string } {
  const code = randomBytes(TOKEN_RANDOM_BYTES).toString("base64url");
  return { code, codeHash: hashOAuthToken(code) };
}

export function generateOAuthTokenPair(): {
  accessToken: string;
  accessTokenHash: string;
  refreshToken: string;
  refreshTokenHash: string;
} {
  const accessToken = `${OAUTH_ACCESS_TOKEN_PREFIX}${randomBytes(TOKEN_RANDOM_BYTES).toString("base64url")}`;
  const refreshToken = `${OAUTH_REFRESH_TOKEN_PREFIX}${randomBytes(TOKEN_RANDOM_BYTES).toString("base64url")}`;
  return {
    accessToken,
    accessTokenHash: hashOAuthToken(accessToken),
    refreshToken,
    refreshTokenHash: hashOAuthToken(refreshToken),
  };
}

export function extractBearerOAuthToken(
  authorizationHeader: string | undefined,
): string | null {
  if (!authorizationHeader) return null;
  const match = BEARER_OAUTH_ACCESS_RE.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

export function assertValidPkceChallenge(raw: unknown): string {
  if (typeof raw !== "string" || !PKCE_CHALLENGE_RE.test(raw.trim())) {
    throw new AppError(
      400,
      "INVALID_CODE_CHALLENGE",
      "无效的 PKCE code_challenge",
    );
  }
  return raw.trim();
}

export function verifyPkceS256(
  codeVerifier: string,
  expectedChallenge: string,
): boolean {
  if (!PKCE_VERIFIER_RE.test(codeVerifier)) return false;
  const computed = createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");
  const a = Buffer.from(computed, "utf8");
  const b = Buffer.from(expectedChallenge, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Restricts CLI loopback redirects to RFC 8252 `http://127.0.0.1:<port>/callback`
 * or `http://localhost:<port>/callback` to prevent open redirect / token theft.
 */
export function validateLoopbackRedirectUri(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new AppError(400, "INVALID_REDIRECT_URI", "缺少回调地址 redirectUri");
  }
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new AppError(400, "INVALID_REDIRECT_URI", "回调地址格式无效");
  }

  if (parsed.protocol !== "http:") {
    throw new AppError(
      400,
      "INVALID_REDIRECT_URI",
      "CLI 回调地址仅支持本地 http 回环地址",
    );
  }
  if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
    throw new AppError(
      400,
      "INVALID_REDIRECT_URI",
      "回调地址仅允许 127.0.0.1 或 localhost",
    );
  }
  const port = Number(parsed.port);
  if (!parsed.port || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AppError(
      400,
      "INVALID_REDIRECT_URI",
      "回调地址必须指定有效的本地端口",
    );
  }
  if (parsed.pathname !== "/callback") {
    throw new AppError(400, "INVALID_REDIRECT_URI", "回调路径必须为 /callback");
  }
  if (parsed.username || parsed.password || parsed.hash || parsed.search) {
    throw new AppError(
      400,
      "INVALID_REDIRECT_URI",
      "回调地址不能包含认证信息、查询参数或锚点",
    );
  }

  return `${parsed.protocol}//${parsed.hostname}:${port}${parsed.pathname}`;
}
