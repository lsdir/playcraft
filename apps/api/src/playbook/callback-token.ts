import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  PlaybookDependencyBinding,
  PlaybookModelBinding,
} from "@pc/shared";
import { AppError } from "../errors.ts";

export interface PlaybookCallbackClaims {
  readonly tenantId: string;
  readonly parentExecutionId: string;
  readonly traceId: string;
  readonly callDepth: number;
  readonly actorUsername: string;
  readonly allowedPlaybooks: readonly Pick<
    PlaybookDependencyBinding,
    "alias" | "playbookId" | "playbookVersionId"
  >[];
  readonly allowedModels?: readonly Pick<
    PlaybookModelBinding,
    "alias" | "providerId" | "modelId"
  >[];
  readonly exp: number;
}

const DEFAULT_TOKEN_TTL_MS = 5 * 60 * 1000;
// Stay comfortably under Node.js's default 16 KiB HTTP header limit.
export const MAX_CALLBACK_TOKEN_LENGTH = 12_288;

function sign(payloadB64: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadB64).digest("base64url");
}

export function issuePlaybookCallbackToken(
  claims: Omit<PlaybookCallbackClaims, "exp">,
  secret: string,
  ttlMs = DEFAULT_TOKEN_TTL_MS,
): string {
  const fullClaims: PlaybookCallbackClaims = {
    ...claims,
    exp: Date.now() + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(fullClaims), "utf8").toString(
    "base64url",
  );
  const sig = sign(payloadB64, secret);
  const token = `${payloadB64}.${sig}`;
  if (token.length > MAX_CALLBACK_TOKEN_LENGTH) {
    throw new AppError(
      400,
      "CALLBACK_TOKEN_TOO_LARGE",
      "当前版本绑定的依赖过多，超出内部回调令牌大小限制",
    );
  }
  return token;
}

export function verifyPlaybookCallbackToken(
  token: string,
  secret: string,
): PlaybookCallbackClaims | null {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!payloadB64 || !sig) return null;

  const expected = sign(payloadB64, secret);
  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");
  if (
    sigBuf.length !== expectedBuf.length ||
    !timingSafeEqual(sigBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    ) as PlaybookCallbackClaims;
    if (
      !parsed ||
      typeof parsed.tenantId !== "string" ||
      typeof parsed.parentExecutionId !== "string" ||
      typeof parsed.traceId !== "string" ||
      typeof parsed.callDepth !== "number" ||
      typeof parsed.exp !== "number" ||
      !Array.isArray(parsed.allowedPlaybooks)
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}
