import { createHmac } from "node:crypto";
import { DEFAULT_RUNTIME_MAX_TIMEOUT_MS } from "@pc/shared";

export type AppProfile = "development" | "production";

export interface S3Config {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKey: string;
  readonly secretKey: string;
  readonly forcePathStyle: boolean;
}

export interface PlaybookRuntimeConfig {
  readonly maxTimeoutMs: number;
  readonly callbackSecret: string;
  readonly callbackUrl: string;
  readonly llmCallbackUrl: string;
}

export interface ApiConfig {
  readonly profile: AppProfile;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly host: string;
  readonly port: number;
  readonly trustProxy: boolean | string | string[];
  readonly isProduction: boolean;
  readonly sessionTtlDays: number;
  readonly secretEncryptionKey: string;
  readonly playbook: PlaybookRuntimeConfig;
  readonly s3: S3Config;
}

interface ProfileDefaults {
  readonly host: string;
  readonly port: number;
  readonly sessionTtlDays: number;
  readonly s3Region: string;
  readonly s3Bucket: string;
  readonly s3ForcePathStyle: boolean;
  readonly databaseUrl?: string;
  readonly redisUrl?: string;
  readonly secretEncryptionKey?: string;
  readonly s3Endpoint?: string;
  readonly s3AccessKey?: string;
  readonly s3SecretKey?: string;
}

const BASE_DEFAULTS: ProfileDefaults = {
  host: "0.0.0.0",
  port: 3000,
  sessionTtlDays: 7,
  s3Region: "us-east-1",
  s3Bucket: "playcraft",
  s3ForcePathStyle: true,
};

const DEVELOPMENT_DEFAULTS: ProfileDefaults = {
  ...BASE_DEFAULTS,
  databaseUrl: "postgres://pc:pc_dev_password@localhost:5432/playcraft",
  redisUrl: "redis://localhost:6379",
  secretEncryptionKey: "pc-dev-secret-encryption-key-change-in-production",
  s3Endpoint: "http://localhost:9000",
  s3AccessKey: "pc_s3_access",
  s3SecretKey: "pc_s3_secret_key",
};

const PRODUCTION_DEFAULTS: ProfileDefaults = {
  ...BASE_DEFAULTS,
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const isProduction = env.NODE_ENV === "production";
  const profile: AppProfile = isProduction ? "production" : "development";
  const defaults = isProduction ? PRODUCTION_DEFAULTS : DEVELOPMENT_DEFAULTS;

  const missing: string[] = [];
  const databaseUrl = resolveSetting(
    env.DATABASE_URL,
    defaults.databaseUrl,
    "DATABASE_URL",
    missing,
  );
  const redisUrl = resolveSetting(
    env.REDIS_URL,
    defaults.redisUrl,
    "REDIS_URL",
    missing,
  );
  const secretEncryptionKey = resolveSetting(
    env.SECRET_ENCRYPTION_KEY,
    defaults.secretEncryptionKey,
    "SECRET_ENCRYPTION_KEY",
    missing,
  );
  const s3Endpoint = resolveSetting(
    env.S3_ENDPOINT,
    defaults.s3Endpoint,
    "S3_ENDPOINT",
    missing,
  );
  const s3AccessKey = resolveSetting(
    env.S3_ACCESS_KEY,
    defaults.s3AccessKey,
    "S3_ACCESS_KEY",
    missing,
  );
  const s3SecretKey = resolveSetting(
    env.S3_SECRET_KEY,
    defaults.s3SecretKey,
    "S3_SECRET_KEY",
    missing,
  );

  if (missing.length > 0) {
    throw new Error(
      `Missing required configuration for ${profile} profile: ${missing.join(", ")}`,
    );
  }

  const port = Number(env.PORT ?? defaults.port);
  const sessionTtlDays = Number(
    env.SESSION_TTL_DAYS ?? defaults.sessionTtlDays,
  );

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid PORT value: ${env.PORT}`);
  }
  if (!Number.isFinite(sessionTtlDays) || sessionTtlDays <= 0) {
    throw new Error(`Invalid SESSION_TTL_DAYS value: ${env.SESSION_TTL_DAYS}`);
  }

  const rawMaxTimeout = env.PLAYBOOK_MAX_TIMEOUT_MS?.trim();
  const maxTimeoutMs = rawMaxTimeout
    ? Number(rawMaxTimeout)
    : DEFAULT_RUNTIME_MAX_TIMEOUT_MS;
  if (!Number.isInteger(maxTimeoutMs) || maxTimeoutMs <= 0) {
    throw new Error(
      `Invalid PLAYBOOK_MAX_TIMEOUT_MS value: ${env.PLAYBOOK_MAX_TIMEOUT_MS}`,
    );
  }

  const rawCallbackUrl = env.PLAYBOOK_CALLBACK_URL?.trim();
  if (isProduction && !rawCallbackUrl) {
    throw new Error(
      "Missing required configuration for production profile: PLAYBOOK_CALLBACK_URL",
    );
  }
  const callbackUrl =
    rawCallbackUrl || `http://127.0.0.1:${port}/api/internal/playbooks/invoke`;
  if (isProduction && env.ALLOW_LOCAL_CALLBACK_URL !== "true") {
    let parsedCb: URL;
    try {
      parsedCb = new URL(callbackUrl);
    } catch {
      throw new Error(`Invalid PLAYBOOK_CALLBACK_URL value: ${callbackUrl}`);
    }
    const cbHost = parsedCb.hostname.toLowerCase();
    if (cbHost === "127.0.0.1" || cbHost === "localhost" || cbHost === "::1") {
      throw new Error(
        `PLAYBOOK_CALLBACK_URL must not point to loopback in production (${callbackUrl}); set an internal service URL or ALLOW_LOCAL_CALLBACK_URL=true`,
      );
    }
  }

  const llmCallbackUrl =
    env.PLAYBOOK_LLM_CALLBACK_URL?.trim() ||
    callbackUrl.replace(/\/invoke\/?$/, "/llm");
  const callbackSecret =
    env.PLAYBOOK_CALLBACK_SECRET?.trim() ||
    createHmac("sha256", secretEncryptionKey)
      .update("playcraft:playbook-callback:v1")
      .digest("hex");

  return {
    profile,
    databaseUrl,
    redisUrl,
    host: env.HOST ?? defaults.host,
    port,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    isProduction,
    sessionTtlDays,
    secretEncryptionKey,
    playbook: {
      maxTimeoutMs,
      callbackSecret,
      callbackUrl,
      llmCallbackUrl,
    },
    s3: {
      endpoint: s3Endpoint,
      region: env.S3_REGION ?? defaults.s3Region,
      bucket: env.S3_BUCKET ?? defaults.s3Bucket,
      accessKey: s3AccessKey,
      secretKey: s3SecretKey,
      forcePathStyle:
        env.S3_FORCE_PATH_STYLE !== undefined
          ? env.S3_FORCE_PATH_STYLE !== "false"
          : defaults.s3ForcePathStyle,
    },
  };
}

function parseTrustProxy(raw: string | undefined): boolean | string | string[] {
  const trimmed = raw?.trim();
  if (!trimmed || trimmed === "false") return false;
  if (trimmed === "true") return true;
  if (trimmed.includes(",")) {
    return trimmed
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return trimmed;
}

function resolveSetting(
  envValue: string | undefined,
  fallback: string | undefined,
  envName: string,
  missing: string[],
): string {
  const trimmed = envValue?.trim();
  if (trimmed) return trimmed;
  if (fallback !== undefined) return fallback;
  missing.push(envName);
  return "";
}
