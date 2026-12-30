import {
  DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY,
  DEFAULT_RUNTIME_MAX_CONCURRENCY,
  DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
} from "@pc/shared";

export interface RuntimeConfig {
  readonly redisUrl: string;
  readonly host: string;
  readonly healthPort: number;
  readonly maxConcurrency: number;
  readonly interactiveMaxConcurrency: number;
  readonly maxTimeoutMs: number;
  readonly shutdownGraceMs: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeConfig {
  return {
    redisUrl: (env.REDIS_URL ?? "redis://127.0.0.1:6379").trim(),
    host: (env.HOST ?? "0.0.0.0").trim(),
    // Always default to 4100 and read RUNTIME_HEALTH_PORT so loading a shared
    // root .env with API's PORT=3000 never causes a port collision.
    healthPort: parsePositiveInt(env.RUNTIME_HEALTH_PORT, 4100),
    maxConcurrency: parsePositiveInt(
      env.RUNTIME_MAX_CONCURRENCY,
      DEFAULT_RUNTIME_MAX_CONCURRENCY,
    ),
    interactiveMaxConcurrency: parsePositiveInt(
      env.RUNTIME_INTERACTIVE_CONCURRENCY,
      DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY,
    ),
    maxTimeoutMs: parsePositiveInt(
      env.RUNTIME_MAX_TIMEOUT_MS,
      DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
    ),
    shutdownGraceMs: parsePositiveInt(env.RUNTIME_SHUTDOWN_GRACE_MS, 30_000),
  };
}
