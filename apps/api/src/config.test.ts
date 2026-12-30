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
      PLAYBOOK_CALLBACK_URL:
        "http://api.internal:8080/api/internal/playbooks/invoke",
      TRUST_PROXY: "true",
      PORT: "8080",
    });
    expect(config.profile).toBe("production");
    expect(config.isProduction).toBe(true);
    expect(config.port).toBe(8080);
    expect(config.trustProxy).toBe(true);
    expect(config.playbook.callbackUrl).toBe(
      "http://api.internal:8080/api/internal/playbooks/invoke",
    );
    expect(config.playbook.llmCallbackUrl).toBe(
      "http://api.internal:8080/api/internal/playbooks/llm",
    );
    expect(config.s3.bucket).toBe("playcraft");
  });

  it("rejects missing or loopback PLAYBOOK_CALLBACK_URL in production", () => {
    const baseProdEnv = {
      NODE_ENV: "production",
      DATABASE_URL: "postgres://prod:pass@db.internal:5432/af",
      REDIS_URL: "redis://redis.internal:6379",
      SECRET_ENCRYPTION_KEY: "prod-secret-encryption-key",
      S3_ENDPOINT: "https://s3.internal",
      S3_ACCESS_KEY: "prod-key",
      S3_SECRET_KEY: "prod-secret",
    };
    expect(() => loadConfig(baseProdEnv)).toThrow(/PLAYBOOK_CALLBACK_URL/);
    expect(() =>
      loadConfig({
        ...baseProdEnv,
        PLAYBOOK_CALLBACK_URL:
          "http://127.0.0.1:3000/api/internal/playbooks/invoke",
      }),
    ).toThrow(/loopback/);
  });
});
