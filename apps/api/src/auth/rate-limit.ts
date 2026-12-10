import { createHash, randomUUID } from "node:crypto";

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS_PER_IP = 30;
const DEFAULT_MAX_ATTEMPTS_PER_ACCOUNT = 10;
const DEFAULT_KEY_PREFIX = "af:ratelimit:login";
const MAX_IP_SEGMENT_LENGTH = 64;

const CONSUME_SLIDING_WINDOW_LUA = `
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local member = ARGV[3]
local cutoff = now - windowMs

local ipKey = KEYS[1]
local ipLimit = tonumber(ARGV[4])
redis.call('ZREMRANGEBYSCORE', ipKey, '-inf', cutoff)
local ipCount = redis.call('ZCARD', ipKey)
if ipCount >= ipLimit then
  local oldest = redis.call('ZRANGE', ipKey, 0, 0, 'WITHSCORES')
  local oldestScore = tonumber(oldest[2]) or now
  local retryAfterMs = math.max(1000, oldestScore + windowMs - now)
  return {0, math.ceil(retryAfterMs / 1000)}
end

local accountKey = KEYS[2]
if accountKey then
  local accountLimit = tonumber(ARGV[5])
  redis.call('ZREMRANGEBYSCORE', accountKey, '-inf', cutoff)
  local accountCount = redis.call('ZCARD', accountKey)
  if accountCount >= accountLimit then
    local oldest = redis.call('ZRANGE', accountKey, 0, 0, 'WITHSCORES')
    local oldestScore = tonumber(oldest[2]) or now
    local retryAfterMs = math.max(1000, oldestScore + windowMs - now)
    return {0, math.ceil(retryAfterMs / 1000)}
  end
  redis.call('ZADD', accountKey, now, member)
  redis.call('PEXPIRE', accountKey, windowMs)
end

redis.call('ZADD', ipKey, now, member)
redis.call('PEXPIRE', ipKey, windowMs)
return {1, 0}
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
  consume(ip: string, username: string): Promise<RateLimitDecision>;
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

  async consume(ip: string, username: string): Promise<RateLimitDecision> {
    const now = this.#now();
    const member = `${now}:${randomUUID()}`;
    const ipKey = this.#buildIpKey(ip);
    const accountKey = this.#buildAccountKey(ip, username);

    try {
      const raw = (
        accountKey
          ? await this.#redis.eval(
              CONSUME_SLIDING_WINDOW_LUA,
              2,
              ipKey,
              accountKey,
              now,
              this.#windowMs,
              member,
              this.#maxPerIp,
              this.#maxPerAccount,
            )
          : await this.#redis.eval(
              CONSUME_SLIDING_WINDOW_LUA,
              1,
              ipKey,
              now,
              this.#windowMs,
              member,
              this.#maxPerIp,
            )
      ) as [number, number];

      if (Number(raw?.[0]) === 1) {
        return { allowed: true };
      }
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Number(raw?.[1] ?? 1)),
      };
    } catch (error) {
      this.#onError?.(error);
      return { allowed: true };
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

  #buildIpKey(ip: string): string {
    return `${this.#keyPrefix}:ip:${normalizeIpSegment(ip)}`;
  }

  #buildAccountKey(ip: string, username: string): string | null {
    const userHash = hashUsername(username);
    if (!userHash) return null;
    return `${this.#keyPrefix}:account:${normalizeIpSegment(ip)}:${userHash}`;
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

  async consume(ip: string, username: string): Promise<RateLimitDecision> {
    const now = this.#now();
    const ipKey = normalizeIpSegment(ip);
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
    if (accountKey) {
      const accountDecision = this.#checkBucket(
        this.#accountBuckets,
        accountKey,
        this.#maxPerAccount,
        now,
      );
      if (!accountDecision.allowed) {
        return accountDecision;
      }
      this.#appendTimestamp(this.#accountBuckets, accountKey, now);
    }

    this.#appendTimestamp(this.#ipBuckets, ipKey, now);
    return { allowed: true };
  }

  async recordSuccess(ip: string, username: string): Promise<void> {
    const ipKey = normalizeIpSegment(ip);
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

function normalizeIpSegment(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return "unknown";
  return normalized.slice(0, MAX_IP_SEGMENT_LENGTH);
}

function hashUsername(username: string): string | null {
  const normalizedUser = username.trim().toLowerCase();
  if (!normalizedUser) return null;
  return createHash("sha256").update(normalizedUser).digest("hex").slice(0, 32);
}

function buildLocalAccountKey(ipKey: string, username: string): string | null {
  const userHash = hashUsername(username);
  if (!userHash) return null;
  return `${ipKey}:${userHash}`;
}
