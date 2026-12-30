import type { PermissionCode } from "@pc/shared";
import type { Redis } from "ioredis";

export interface OAuthAuthorizationCodePayload {
  readonly clientId: string;
  readonly userId: string;
  readonly tenantId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly permissions: PermissionCode[];
  readonly deviceLabel: string;
}

export interface OAuthCodeStore {
  store(
    codeHash: string,
    payload: OAuthAuthorizationCodePayload,
    ttlSeconds: number,
  ): Promise<void>;
  consume(codeHash: string): Promise<OAuthAuthorizationCodePayload | null>;
}

const CODE_KEY_PREFIX = "pc:oauth:code:";

export class RedisOAuthCodeStore implements OAuthCodeStore {
  readonly #redis: Redis;

  constructor(redis: Redis) {
    this.#redis = redis;
  }

  async store(
    codeHash: string,
    payload: OAuthAuthorizationCodePayload,
    ttlSeconds: number,
  ): Promise<void> {
    await this.#redis.set(
      `${CODE_KEY_PREFIX}${codeHash}`,
      JSON.stringify(payload),
      "EX",
      Math.max(1, Math.trunc(ttlSeconds)),
    );
  }

  async consume(
    codeHash: string,
  ): Promise<OAuthAuthorizationCodePayload | null> {
    const raw = await this.#redis.getdel(`${CODE_KEY_PREFIX}${codeHash}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as OAuthAuthorizationCodePayload;
    } catch {
      return null;
    }
  }
}

/** Test-only in-memory code store. Never use in production. */
export class InMemoryOAuthCodeStore implements OAuthCodeStore {
  readonly #items = new Map<
    string,
    { payload: OAuthAuthorizationCodePayload; expiresAtMs: number }
  >();

  async store(
    codeHash: string,
    payload: OAuthAuthorizationCodePayload,
    ttlSeconds: number,
  ): Promise<void> {
    this.#items.set(codeHash, {
      payload: structuredClone(payload),
      expiresAtMs: Date.now() + ttlSeconds * 1_000,
    });
  }

  async consume(
    codeHash: string,
  ): Promise<OAuthAuthorizationCodePayload | null> {
    const entry = this.#items.get(codeHash);
    if (!entry) return null;
    this.#items.delete(codeHash);
    if (entry.expiresAtMs <= Date.now()) return null;
    return structuredClone(entry.payload);
  }
}
