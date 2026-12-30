import { createHmac } from "node:crypto";
import { Redis } from "ioredis";
import { DrizzleAgentBuildJobRepository } from "./agent-build/repository.ts";
import { AgentBuildService } from "./agent-build/service.ts";
import { RedisAppCredentialRateLimiter } from "./app-credential/rate-limit.ts";
import { DrizzleAppCredentialRepository } from "./app-credential/repository.ts";
import { AppCredentialService } from "./app-credential/service.ts";
import { buildApp } from "./app.ts";
import { bootstrapAuthData } from "./auth/bootstrap.ts";
import { RedisLoginRateLimiter } from "./auth/rate-limit.ts";
import { PgAuthRepository } from "./auth/repository.ts";
import { AuthService } from "./auth/service.ts";
import { loadConfig } from "./config.ts";
import { DrizzleConnectorRepository } from "./connector/repository.ts";
import { ConnectorService } from "./connector/service.ts";
import { createDatabase } from "./db/client.ts";
import { PgModelProviderRepository } from "./model/repository.ts";
import { ModelService } from "./model/service.ts";
import { PgOperationLogRepository } from "./operation-log/repository.ts";
import { PlaybookAiAssistant } from "./playbook/ai-assistant.ts";
import { DrizzlePlaybookExecutionRepository } from "./playbook/execution-repository.ts";
import { BullMqPlaybookRunner } from "./playbook/queue-runner.ts";
import { PgPlaybookRepository } from "./playbook/repository.ts";
import { PlaybookRunnerRegistry } from "./playbook/runner.ts";
import { PlaybookService } from "./playbook/service.ts";
import { registerBuiltinJobs } from "./scheduler/builtin-jobs.ts";
import { BullMqJobScheduler } from "./scheduler/engine.ts";
import { PgScheduledJobRepository } from "./scheduler/repository.ts";
import { SchedulerService } from "./scheduler/service.ts";
import { S3ObjectStorage } from "./storage/object-storage.ts";

const config = loadConfig();
const { db, pool } = createDatabase(config.databaseUrl);

const loggerRef: {
  warn?: (obj: unknown, msg: string) => void;
  info?: (msg: string) => void;
} = {};
let redisUnavailableLogged = false;

const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  retryStrategy(times) {
    return Math.min(times * 500, 10_000);
  },
});

redis.on("error", (error) => {
  if (!redisUnavailableLogged) {
    redisUnavailableLogged = true;
    loggerRef.warn?.(
      { err: error },
      "Redis connection unavailable; retrying in background",
    );
  }
});

redis.on("ready", () => {
  if (redisUnavailableLogged) {
    redisUnavailableLogged = false;
    loggerRef.info?.("Redis connection restored");
  }
});

const authRepository = new PgAuthRepository(db);
const operationLogRepository = new PgOperationLogRepository(db);
const scheduledJobRepository = new PgScheduledJobRepository(db);
const modelProviderRepository = new PgModelProviderRepository(db);
const playbookRepository = new PgPlaybookRepository(db);
const playbookExecutionRepository = new DrizzlePlaybookExecutionRepository(db);
const appCredentialRepository = new DrizzleAppCredentialRepository(db);
const appCredentialRateLimiter = new RedisAppCredentialRateLimiter(redis, {
  onError(error) {
    loggerRef.warn?.({ err: error }, "Redis app credential rate limiter error");
  },
});
const appCredentialService = new AppCredentialService(appCredentialRepository, {
  rateLimiter: appCredentialRateLimiter,
  onLogError(error) {
    loggerRef.warn?.({ err: error }, "Failed to record app credential log");
  },
});
const objectStorage = new S3ObjectStorage(config.s3);

await bootstrapAuthData(authRepository);

const authService = new AuthService(
  authRepository,
  config.sessionTtlDays,
  objectStorage,
);

const jobScheduler = new BullMqJobScheduler({
  redisUrl: config.redisUrl,
  onError(error, context) {
    loggerRef.warn?.({ err: error }, context);
  },
});
const schedulerService = new SchedulerService(
  scheduledJobRepository,
  jobScheduler,
);
registerBuiltinJobs(
  schedulerService,
  authService,
  playbookExecutionRepository,
  appCredentialService,
);

const modelService = new ModelService(
  modelProviderRepository,
  config.secretEncryptionKey,
);
const playbookAiAssistant = new PlaybookAiAssistant(modelService);
const maxPlaybookTimeoutMs = Number(process.env.PLAYBOOK_MAX_TIMEOUT_MS);
const queuePlaybookRunner = new BullMqPlaybookRunner({
  redisUrl: config.redisUrl,
  ...(Number.isInteger(maxPlaybookTimeoutMs) && maxPlaybookTimeoutMs > 0
    ? { maxTimeoutMs: maxPlaybookTimeoutMs }
    : {}),
  onError(error, context) {
    loggerRef.warn?.({ err: error }, context);
  },
});
const playbookRunnerRegistry = new PlaybookRunnerRegistry().register(
  "queue",
  () => queuePlaybookRunner,
);
const playbookRunner = playbookRunnerRegistry.get("queue");
const connectorRepository = new DrizzleConnectorRepository(db);
const connectorService = new ConnectorService(
  connectorRepository,
  queuePlaybookRunner,
);
const callbackSecret =
  process.env.PLAYBOOK_CALLBACK_SECRET?.trim() ||
  createHmac("sha256", config.secretEncryptionKey)
    .update("playcraft:playbook-callback:v1")
    .digest("hex");
const callbackUrl = (
  process.env.PLAYBOOK_CALLBACK_URL ??
  `http://127.0.0.1:${config.port}/api/internal/playbooks/invoke`
).trim();
const llmCallbackUrl = (
  process.env.PLAYBOOK_LLM_CALLBACK_URL ??
  callbackUrl.replace(/\/invoke\/?$/, "/llm")
).trim();
const playbookService = new PlaybookService(
  playbookRepository,
  playbookAiAssistant,
  playbookRunner,
  connectorService,
  playbookExecutionRepository,
  {
    secret: callbackSecret,
    url: callbackUrl,
    llmUrl: llmCallbackUrl,
  },
  modelService,
  Number.isInteger(maxPlaybookTimeoutMs) && maxPlaybookTimeoutMs > 0
    ? { maxTimeoutMs: maxPlaybookTimeoutMs }
    : undefined,
);
const agentBuildJobRepository = new DrizzleAgentBuildJobRepository(db);
const agentBuildService = new AgentBuildService({
  repo: agentBuildJobRepository,
  modelService,
  playbookService,
  playbookAi: playbookAiAssistant,
  connectorService,
  redis,
});

const loginRateLimiter = new RedisLoginRateLimiter(redis, {
  onError(error) {
    loggerRef.warn?.({ err: error }, "Redis login rate limiter error");
  },
});

const app = buildApp({
  authService,
  loginRateLimiter,
  operationLogRepository,
  schedulerService,
  modelService,
  playbookService,
  playbookExecutionRepository,
  playbookCallbackSecret: callbackSecret,
  connectorService,
  agentBuildService,
  appCredentialService,
  isProduction: config.isProduction,
  trustProxy: config.trustProxy,
  checkReady: async () => {
    try {
      await pool.query("SELECT 1");
      await redis.ping();
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  },
});

loggerRef.warn = (obj, msg) => app.log.warn(obj, msg);
loggerRef.info = (msg) => app.log.info(msg);

try {
  await queuePlaybookRunner.start();
} catch (error) {
  app.log.warn(
    { err: error },
    "Playbook queue runner initialization deferred until Redis is reachable",
  );
}

try {
  await schedulerService.start();
} catch (error) {
  app.log.warn(
    { err: error },
    "Distributed scheduler initialization deferred until Redis is reachable",
  );
}

try {
  await objectStorage.ensureBucket();
} catch (error) {
  app.log.warn(
    { err: error },
    "Object storage bucket initialization deferred until S3 endpoint is reachable",
  );
}

let shuttingDown = false;
const shutdown = async (): Promise<number> => {
  if (shuttingDown) return 0;
  shuttingDown = true;
  let exitCode = 0;
  try {
    await app.close();
    await agentBuildService.close();
    await queuePlaybookRunner.close();
    await schedulerService.close();
    await redis.quit().catch(() => {
      redis.disconnect();
    });
    await pool.end();
  } catch (error) {
    app.log.error({ err: error }, "Error during graceful shutdown");
    exitCode = 1;
  }
  return exitCode;
};

process.on("SIGINT", () => {
  void shutdown().then((code) => process.exit(code));
});
process.on("SIGTERM", () => {
  void shutdown().then((code) => process.exit(code));
});

await app.listen({ host: config.host, port: config.port });
