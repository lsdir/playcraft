import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

describe("loadConfig profiles", () => {
  it("uses development defaults when NODE_ENV is not production", () => {
    const config = loadConfig({ NODE_ENV: "development" });
    expect(config.profile).toBe("development");
    expect(config.isProduction).toBe(false);
    expect(config.databaseUrl).toContain("localhost:5432");
    expect(config.redisUrl).toBe("redis://localhost:6379");
    expect(config.s3.endpoint).toBe("http://localhost:9000");
  });

  it("fails fast in production when required secrets or endpoints are missing", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(
      /DATABASE_URL.*REDIS_URL.*SECRET_ENCRYPTION_KEY.*S3_ENDPOINT.*S3_ACCESS_KEY.*S3_SECRET_KEY/,
    );
  });

  it("loads production config when all required env vars are provided", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgres://prod:pass@db.internal:5432/af",
      REDIS_URL: "redis://redis.internal:6379",
      SECRET_ENCRYPTION_KEY: "prod-secret-encryption-key",
      S3_ENDPOINT: "https://s3.internal",
      S3_ACCESS_KEY: "prod-key",
      S3_SECRET_KEY: "prod-secret",
      PORT: "8080",
    });
    expect(config.profile).toBe("production");
    expect(config.isProduction).toBe(true);
    expect(config.port).toBe(8080);
    expect(config.s3.bucket).toBe("agentic-function");
  });
});
