import { describe, expect, it } from "vitest";
import {
  InMemoryLoginRateLimiter,
  type RateLimitRedisClient,
  RedisLoginRateLimiter,
} from "./rate-limit.ts";

describe("InMemoryLoginRateLimiter", () => {
  it("blocks after exceeding per-account limit and resets after window or success", async () => {
    let now = 1_000_000;
    const limiter = new InMemoryLoginRateLimiter({
      windowMs: 60_000,
      maxAttemptsPerIp: 10,
      maxAttemptsPerAccount: 3,
      now: () => now,
    });

    for (let i = 0; i < 3; i += 1) {
      expect(await limiter.consume("127.0.0.1", "alice")).toEqual({
        allowed: true,
      });
    }

    const blocked = await limiter.consume("127.0.0.1", "alice");
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBe(60);
    }

    expect(await limiter.consume("127.0.0.1", "bob")).toEqual({
      allowed: true,
    });

    now += 61_000;
    expect(await limiter.consume("127.0.0.1", "alice")).toEqual({
      allowed: true,
    });

    await limiter.consume("127.0.0.1", "alice");
    await limiter.recordSuccess("127.0.0.1", "alice");
    expect(await limiter.consume("127.0.0.1", "alice")).toEqual({
      allowed: true,
    });
    expect(await limiter.consume("127.0.0.1", "alice")).toEqual({
      allowed: true,
    });
  });

  it("blocks across usernames once per-IP threshold is reached", async () => {
    const limiter = new InMemoryLoginRateLimiter({
      windowMs: 60_000,
      maxAttemptsPerIp: 4,
      maxAttemptsPerAccount: 10,
    });

    await limiter.consume("10.0.0.1", "u1");
    await limiter.consume("10.0.0.1", "u2");
    await limiter.consume("10.0.0.1", "u3");
    await limiter.consume("10.0.0.1", "u4");

    expect((await limiter.consume("10.0.0.1", "u5")).allowed).toBe(false);
    expect((await limiter.consume("10.0.0.2", "u5")).allowed).toBe(true);
  });
});

describe("RedisLoginRateLimiter", () => {
  it("evaluates atomic consume script with bounded hashed keys and clears account bucket on success", async () => {
    const evalCalls: Array<{
      numkeys: number;
      keys: string[];
    }> = [];
    const deletedKeys: string[] = [];

    const fakeRedis: RateLimitRedisClient = {
      async eval(_script, numkeys, ...args) {
        const keys = args.slice(0, numkeys).map(String);
        evalCalls.push({ numkeys, keys });
        if (keys.some((k) => k.endsWith(":blocked"))) {
          return [0, 42];
        }
        return [1, 0];
      },
      async del(...keys) {
        deletedKeys.push(...keys);
        return keys.length;
      },
    };

    const limiter = new RedisLoginRateLimiter(fakeRedis, {
      windowMs: 60_000,
      maxAttemptsPerIp: 20,
      maxAttemptsPerAccount: 5,
      now: () => 2_000_000,
    });

    const hugeUsername = "a".repeat(5000);
    expect(await limiter.consume("10.0.0.1", hugeUsername)).toEqual({
      allowed: true,
    });
    expect(evalCalls[0]?.numkeys).toBe(2);
    expect(evalCalls[0]?.keys[0]).toBe("pc:ratelimit:login:ip:10.0.0.1");
    expect(evalCalls[0]?.keys[1]?.length).toBeLessThan(80);

    await limiter.recordSuccess("10.0.0.1", hugeUsername);
    expect(deletedKeys).toEqual([evalCalls[0]?.keys[1] ?? ""]);
  });

  it("fails open and notifies onError when Redis is unreachable", async () => {
    const errors: unknown[] = [];
    const brokenRedis: RateLimitRedisClient = {
      async eval() {
        throw new Error("ECONNREFUSED");
      },
      async del() {
        throw new Error("ECONNREFUSED");
      },
    };

    const limiter = new RedisLoginRateLimiter(brokenRedis, {
      onError(err) {
        errors.push(err);
      },
    });

    expect(await limiter.consume("127.0.0.1", "alice")).toEqual({
      allowed: true,
    });
    await limiter.recordSuccess("127.0.0.1", "alice");
    expect(errors).toHaveLength(2);
  });
});
