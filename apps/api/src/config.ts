export interface S3Config {
  readonly endpoint: string;
  readonly region: string;
  readonly bucket: string;
  readonly accessKey: string;
  readonly secretKey: string;
  readonly forcePathStyle: boolean;
}

export interface ApiConfig {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly host: string;
  readonly port: number;
  readonly isProduction: boolean;
  readonly sessionTtlDays: number;
  readonly s3: S3Config;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const databaseUrl =
    env.DATABASE_URL ??
    "postgres://af:af_dev_password@localhost:5432/agentic_function";
  const redisUrl = env.REDIS_URL ?? "redis://localhost:6379";
  const port = Number(env.PORT ?? 3000);
  const sessionTtlDays = Number(env.SESSION_TTL_DAYS ?? 7);

  if (!Number.isInteger(port) || port <= 0) {
    throw new Error(`Invalid PORT value: ${env.PORT}`);
  }
  if (!Number.isFinite(sessionTtlDays) || sessionTtlDays <= 0) {
    throw new Error(`Invalid SESSION_TTL_DAYS value: ${env.SESSION_TTL_DAYS}`);
  }

  return {
    databaseUrl,
    redisUrl,
    host: env.HOST ?? "0.0.0.0",
    port,
    isProduction: env.NODE_ENV === "production",
    sessionTtlDays,
    s3: {
      endpoint: env.S3_ENDPOINT ?? "http://localhost:9000",
      region: env.S3_REGION ?? "us-east-1",
      bucket: env.S3_BUCKET ?? "agentic-function",
      accessKey: env.S3_ACCESS_KEY ?? "af_s3_access",
      secretKey: env.S3_SECRET_KEY ?? "af_s3_secret_key",
      forcePathStyle: (env.S3_FORCE_PATH_STYLE ?? "true") !== "false",
    },
  };
}
