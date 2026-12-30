import { createHash, randomBytes } from "node:crypto";

export const APP_CREDENTIAL_KEY_PREFIX = "pc_sk_";
const KEY_RANDOM_BYTES = 32;
const BEARER_KEY_RE = /^Bearer\s+(pc_sk_[A-Za-z0-9_-]{32,128})$/;

export interface GeneratedAppCredentialKey {
  readonly secretKey: string;
  readonly keyHash: string;
}

export function hashAppCredentialKey(secretKey: string): string {
  return createHash("sha256").update(secretKey).digest("hex");
}

export function generateAppCredentialKey(): GeneratedAppCredentialKey {
  const randomPart = randomBytes(KEY_RANDOM_BYTES).toString("base64url");
  const secretKey = `${APP_CREDENTIAL_KEY_PREFIX}${randomPart}`;
  return {
    secretKey,
    keyHash: hashAppCredentialKey(secretKey),
  };
}

export function extractBearerApiKey(
  authorizationHeader: string | undefined,
): string | null {
  if (!authorizationHeader) return null;
  const match = BEARER_KEY_RE.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

export function formatAppCredentialActor(credentialName: string): string {
  const prefix = "app:";
  const maxNameLen = 64 - prefix.length;
  return `${prefix}${credentialName.slice(0, maxNameLen)}`;
}
