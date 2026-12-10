import { randomUUID } from "node:crypto";

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS_PER_IP = 30;
const DEFAULT_MAX_ATTEMPTS_PER_ACCOUNT = 10;
const DEFAULT_KEY_PREFIX = "af:ratelimit:login";

const CHECK_SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local cutoff = now - windowMs
redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
local count = redis.call('ZCARD', key)
if count < limit then
  return {1, 0}
end
local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
local oldestScore = tonumber(oldest[2]) or now
local retryAfterMs = math.max(1000, oldestScore + windowMs - now)
return {0, math.ceil(retryAfterMs / 1000)}
`;

const RECORD_FAILURE_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local member = ARGV[3]
local cutoff = now - windowMs
redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff)
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
return 1
`;

export interface LoginRateLimiterOptions {
  readonly windowMs?: number;
  readonly maxAttemptsPerIp?: number;
  readonly maxAttemptsPerAccount?: number;
  readonly keyPrefix?: string;
  readonly now?: () => number;
  readonly onError?: (error: unknown) => void;
}

export type RateLimitDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly retryAfterSeconds: number };

export interface LoginRateLimiter {
  check(ip: string, username: string): Promise<RateLimitDecision>;
  recordFailure(ip: string, username: string): Promise<void>;
  recordSuccess(ip: string, username: string): Promise<void>;
}

export interface RateLimitRedisClient {
  eval(
    script: string,
    numkeys: number,
    ...args: (string | number)[]
  ): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
}

export class RedisLoginRateLimiter implements LoginRateLimiter {
  readonly #redis: RateLimitRedisClient;
  readonly #windowMs: number;
  readonly #maxPerIp: number;
  readonly #maxPerAccount: number;
  readonly #keyPrefix: string;
  readonly #now: () => number;
  readonly #onError?: (error: unknown) => void;

  constructor(
    redis: RateLimitRedisClient,
    options: LoginRateLimiterOptions = {},
  ) {
    this.#redis = redis;
    this.#windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.#maxPerIp = options.maxAttemptsPerIp ?? DEFAULT_MAX_ATTEMPTS_PER_IP;
    this.#maxPerAccount =
      options.maxAttemptsPerAccount ?? DEFAULT_MAX_ATTEMPTS_PER_ACCOUNT;
    this.#keyPrefix = options.keyPrefix ?? DEFAULT_KEY_PREFIX;
    this.#now = options.now ?? Date.now;
    this.#onError = options.onError;
  }

  async check(ip: string, username: string): Promise<RateLimitDecision> {
    const now = this.#now();
    const ipKey = this.#buildIpKey(ip);

    try {
      const ipDecision = await this.#checkKey(ipKey, this.#maxPerIp, now);
      if (!ipDecision.allowed) {
        return ipDecision;
      }

      const accountKey = this.#buildAccountKey(ip, username);
      if (!accountKey) {
        return { allowed: true };
      }

      return await this.#checkKey(accountKey, this.#maxPerAccount, now);
    } catch (error) {
      this.#onError?.(error);
      return { allowed: true };
    }
  }

  async recordFailure(ip: string, username: string): Promise<void> {
    const now = this.#now();
    const member = `${now}:${randomUUID()}`;
    const ipKey = this.#buildIpKey(ip);
    const accountKey = this.#buildAccountKey(ip, username);

    try {
      await this.#redis.eval(
        RECORD_FAILURE_LUA,
        1,
        ipKey,
        now,
        this.#windowMs,
        member,
      );
      if (accountKey) {
        await this.#redis.eval(
          RECORD_FAILURE_LUA,
          1,
          accountKey,
          now,
          this.#windowMs,
          member,
        );
      }
    } catch (error) {
      this.#onError?.(error);
    }
  }

  async recordSuccess(ip: string, username: string): Promise<void> {
    const accountKey = this.#buildAccountKey(ip, username);
    if (!accountKey) return;
    try {
      await this.#redis.del(accountKey);
    } catch (error) {
      this.#onError?.(error);
    }
  }

  async #checkKey(
    key: string,
    limit: number,
    now: number,
  ): Promise<RateLimitDecision> {
    const raw = (await this.#redis.eval(
      CHECK_SLIDING_WINDOW_LUA,
      1,
      key,
      now,
      this.#windowMs,
      limit,
    )) as [number, number];

    if (Number(raw?.[0]) === 1) {
      return { allowed: true };
    }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Number(raw?.[1] ?? 1)),
    };
  }

  #buildIpKey(ip: string): string {
    return `${this.#keyPrefix}:ip:${normalizeSegment(ip)}`;
  }

  #buildAccountKey(ip: string, username: string): string | null {
    const normalizedUser = username.trim().toLowerCase();
    if (!normalizedUser) return null;
    return `${this.#keyPrefix}:account:${normalizeSegment(ip)}:${normalizedUser}`;
  }
}

/**
 * In-memory test double for unit and route integration tests only.
 * Production code must use RedisLoginRateLimiter.
 */
export class InMemoryLoginRateLimiter implements LoginRateLimiter {
  readonly #windowMs: number;
  readonly #maxPerIp: number;
  readonly #maxPerAccount: number;
  readonly #now: () => number;
  readonly #ipBuckets = new Map<string, number[]>();
  readonly #accountBuckets = new Map<string, number[]>();

  constructor(options: LoginRateLimiterOptions = {}) {
    this.#windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
    this.#maxPerIp = options.maxAttemptsPerIp ?? DEFAULT_MAX_ATTEMPTS_PER_IP;
    this.#maxPerAccount =
      options.maxAttemptsPerAccount ?? DEFAULT_MAX_ATTEMPTS_PER_ACCOUNT;
    this.#now = options.now ?? Date.now;
  }

  async check(ip: string, username: string): Promise<RateLimitDecision> {
    const now = this.#now();
    const ipKey = normalizeSegment(ip);
    const ipDecision = this.#checkBucket(
      this.#ipBuckets,
      ipKey,
      this.#maxPerIp,
      now,
    );
    if (!ipDecision.allowed) {
      return ipDecision;
    }

    const accountKey = buildLocalAccountKey(ipKey, username);
    if (!accountKey) {
      return { allowed: true };
    }
    return this.#checkBucket(
      this.#accountBuckets,
      accountKey,
      this.#maxPerAccount,
      now,
    );
  }

  async recordFailure(ip: string, username: string): Promise<void> {
    const now = this.#now();
    const ipKey = normalizeSegment(ip);
    this.#appendTimestamp(this.#ipBuckets, ipKey, now);

    const accountKey = buildLocalAccountKey(ipKey, username);
    if (accountKey) {
      this.#appendTimestamp(this.#accountBuckets, accountKey, now);
    }
  }

  async recordSuccess(ip: string, username: string): Promise<void> {
    const ipKey = normalizeSegment(ip);
    const accountKey = buildLocalAccountKey(ipKey, username);
    if (accountKey) {
      this.#accountBuckets.delete(accountKey);
    }
  }

  #checkBucket(
    map: Map<string, number[]>,
    key: string,
    limit: number,
    now: number,
  ): RateLimitDecision {
    const active = this.#pruneBucket(map, key, now);
    if (active.length < limit) {
      return { allowed: true };
    }
    const oldest = active[0] ?? now;
    const retryAfterMs = Math.max(1000, oldest + this.#windowMs - now);
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  #appendTimestamp(map: Map<string, number[]>, key: string, now: number): void {
    const active = this.#pruneBucket(map, key, now);
    active.push(now);
    map.set(key, active);
  }

  #pruneBucket(map: Map<string, number[]>, key: string, now: number): number[] {
    const existing = map.get(key);
    if (!existing) return [];
    const cutoff = now - this.#windowMs;
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      map.delete(key);
    } else if (active.length !== existing.length) {
      map.set(key, active);
    }
    return active;
  }
}

function normalizeSegment(raw: string): string {
  return raw.trim().toLowerCase() || "unknown";
}

function buildLocalAccountKey(ipKey: string, username: string): string | null {
  const normalizedUser = username.trim().toLowerCase();
  if (!normalizedUser) return null;
  return `${ipKey}:${normalizedUser}`;
}
