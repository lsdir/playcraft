import { describe, expect, it } from "vitest";
import {
  InMemoryLoginRateLimiter,
  type RateLimitRedisClient,
  RedisLoginRateLimiter,
} from "./rate-limit.ts";

describe("InMemoryLoginRateLimiter", () => {
  it("blocks after exceeding per-account failures and resets after window or success", async () => {
    let now = 1_000_000;
    const limiter = new InMemoryLoginRateLimiter({
      windowMs: 60_000,
      maxAttemptsPerIp: 10,
      maxAttemptsPerAccount: 3,
      now: () => now,
    });

    for (let i = 0; i < 3; i += 1) {
      expect(await limiter.check("127.0.0.1", "alice")).toEqual({
        allowed: true,
      });
      await limiter.recordFailure("127.0.0.1", "alice");
    }

    const blocked = await limiter.check("127.0.0.1", "alice");
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBe(60);
    }

    expect(await limiter.check("127.0.0.1", "bob")).toEqual({ allowed: true });

    now += 61_000;
    expect(await limiter.check("127.0.0.1", "alice")).toEqual({
      allowed: true,
    });

    await limiter.recordFailure("127.0.0.1", "alice");
    await limiter.recordFailure("127.0.0.1", "alice");
    await limiter.recordSuccess("127.0.0.1", "alice");
    await limiter.recordFailure("127.0.0.1", "alice");
    await limiter.recordFailure("127.0.0.1", "alice");
    expect(await limiter.check("127.0.0.1", "alice")).toEqual({
      allowed: true,
    });
  });

  it("blocks across usernames once per-IP threshold is reached", async () => {
    const limiter = new InMemoryLoginRateLimiter({
      windowMs: 60_000,
      maxAttemptsPerIp: 4,
      maxAttemptsPerAccount: 10,
    });

    await limiter.recordFailure("10.0.0.1", "u1");
    await limiter.recordFailure("10.0.0.1", "u2");
    await limiter.recordFailure("10.0.0.1", "u3");
    await limiter.recordFailure("10.0.0.1", "u4");

    expect((await limiter.check("10.0.0.1", "u5")).allowed).toBe(false);
    expect((await limiter.check("10.0.0.2", "u5")).allowed).toBe(true);
  });
});

describe("RedisLoginRateLimiter", () => {
  it("evaluates atomic sliding-window keys and clears account bucket on success", async () => {
    const evalCalls: Array<{
      key: string;
      args: (string | number)[];
    }> = [];
    const deletedKeys: string[] = [];

    const fakeRedis: RateLimitRedisClient = {
      async eval(_script, _numkeys, ...args) {
        const key = String(args[0]);
        evalCalls.push({ key, args });
        if (key.includes(":account:10.0.0.1:blocked")) {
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

    expect(await limiter.check("10.0.0.1", "alice")).toEqual({ allowed: true });
    expect(await limiter.check("10.0.0.1", "blocked")).toEqual({
      allowed: false,
      retryAfterSeconds: 42,
    });

    await limiter.recordFailure("10.0.0.1", "alice");
    expect(
      evalCalls.some((c) => c.key === "af:ratelimit:login:ip:10.0.0.1"),
    ).toBe(true);
    expect(
      evalCalls.some(
        (c) => c.key === "af:ratelimit:login:account:10.0.0.1:alice",
      ),
    ).toBe(true);

    await limiter.recordSuccess("10.0.0.1", "alice");
    expect(deletedKeys).toEqual(["af:ratelimit:login:account:10.0.0.1:alice"]);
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

    expect(await limiter.check("127.0.0.1", "alice")).toEqual({
      allowed: true,
    });
    await limiter.recordFailure("127.0.0.1", "alice");
    await limiter.recordSuccess("127.0.0.1", "alice");
    expect(errors).toHaveLength(3);
  });
});
