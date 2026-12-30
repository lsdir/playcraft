import { randomUUID } from "node:crypto";
import type { RateLimitRedisClient } from "../auth/rate-limit.ts";

const WINDOW_MS = 1000;
const DEFAULT_KEY_PREFIX = "pc:ratelimit:app-cred";

const CONSUME_RPS_SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now - windowMs

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local current = redis.call('ZCARD', key)
if current >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2]) or now
  local retryAfterMs = math.max(1000, oldestScore + windowMs - now)
  return {0, 0, math.ceil(retryAfterMs / 1000)}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs + 1000)
local remaining = math.max(0, limit - current - 1)
return {1, remaining, 0}
`;

export type AppCredentialRateLimitDecision =
  | {
      readonly allowed: true;
      readonly limit: number;
      readonly remaining: number;
    }
  | {
      readonly allowed: false;
      readonly limit: number;
      readonly remaining: 0;
      readonly retryAfterSeconds: number;
    };

export interface AppCredentialRateLimiter {
  consume(
    credentialId: string,
    rpsLimit: number,
  ): Promise<AppCredentialRateLimitDecision>;
}

export interface RedisAppCredentialRateLimiterOptions {
  readonly keyPrefix?: string;
  readonly now?: () => number;
  readonly onError?: (error: unknown) => void;
}

export class RedisAppCredentialRateLimiter implements AppCredentialRateLimiter {
  readonly #redis: RateLimitRedisClient;
  readonly #keyPrefix: string;
  readonly #now: () => number;
  readonly #onError?: (error: unknown) => void;

  constructor(
    redis: RateLimitRedisClient,
    options: RedisAppCredentialRateLimiterOptions = {},
  ) {
    this.#redis = redis;
    this.#keyPrefix = options.keyPrefix ?? DEFAULT_KEY_PREFIX;
    this.#now = options.now ?? Date.now;
    this.#onError = options.onError;
  }

  async consume(
    credentialId: string,
    rpsLimit: number,
  ): Promise<AppCredentialRateLimitDecision> {
    const now = this.#now();
    const key = `${this.#keyPrefix}:${credentialId}`;
    const member = `${now}:${randomUUID()}`;

    try {
      const raw = await this.#redis.eval(
        CONSUME_RPS_SLIDING_WINDOW_LUA,
        1,
        key,
        now,
        WINDOW_MS,
        rpsLimit,
        member,
      );
      if (Array.isArray(raw)) {
        const allowed = Number(raw[0]) === 1;
        if (allowed) {
          const remaining = Math.max(0, Number(raw[1]) || 0);
          return { allowed: true, limit: rpsLimit, remaining };
        }
        const retryAfterSeconds = Math.max(1, Number(raw[2]) || 1);
        return {
          allowed: false,
          limit: rpsLimit,
          remaining: 0,
          retryAfterSeconds,
        };
      }
      return {
        allowed: true,
        limit: rpsLimit,
        remaining: Math.max(0, rpsLimit - 1),
      };
    } catch (error) {
      this.#onError?.(error);
      return {
        allowed: true,
        limit: rpsLimit,
        remaining: Math.max(0, rpsLimit - 1),
      };
    }
  }
}

export class InMemoryAppCredentialRateLimiter
  implements AppCredentialRateLimiter
{
  readonly #buckets = new Map<string, number[]>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  async consume(
    credentialId: string,
    rpsLimit: number,
  ): Promise<AppCredentialRateLimitDecision> {
    const now = this.#now();
    const cutoff = now - WINDOW_MS;
    const existing = (this.#buckets.get(credentialId) ?? []).filter(
      (ts) => ts > cutoff,
    );

    if (existing.length >= rpsLimit) {
      this.#buckets.set(credentialId, existing);
      const oldest = existing[0] ?? now;
      const retryAfterMs = Math.max(1000, oldest + WINDOW_MS - now);
      return {
        allowed: false,
        limit: rpsLimit,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    existing.push(now);
    this.#buckets.set(credentialId, existing);
    return {
      allowed: true,
      limit: rpsLimit,
      remaining: Math.max(0, rpsLimit - existing.length),
    };
  }
}
