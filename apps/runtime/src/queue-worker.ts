import { randomUUID } from "node:crypto";
import {
  DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY,
  DEFAULT_RUNTIME_MAX_CONCURRENCY,
  DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
  type PlaybookExecutionErrorCode,
  type PlaybookExecutionRequest,
  type PlaybookExecutionResult,
  RUNTIME_HEARTBEAT_INTERVAL_MS,
  RUNTIME_HEARTBEAT_TTL_SECONDS,
  RUNTIME_QUEUE_NAMES,
  RUNTIME_REDIS_KEYS,
  type RuntimeExecutionEvent,
  type RuntimeNodeSnapshot,
  type RuntimeTaskJobData,
  type RuntimeTaskJobResult,
} from "@pc/shared";
import { type Job, Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import {
  RuntimeCapacityManager,
  type RuntimePoolKind,
  normalizePositiveConcurrency,
} from "./capacity.ts";
import { executeHttpConnector } from "./connector-executor.ts";
import { EXECUTOR_INFO, executePlaybookIsolated } from "./executor.ts";

const DEFAULT_LOCK_DURATION_MS = 60_000;
const DEFAULT_STALLED_INTERVAL_MS = 30_000;
const DEFAULT_SHUTDOWN_GRACE_MS = 30_000;
const CONTROL_COMMAND_TIMEOUT_MS = 5_000;
const EVENT_JOB_OPTS = {
  attempts: 10,
  backoff: { type: "exponential" as const, delay: 2_000 },
  removeOnComplete: true,
  removeOnFail: { count: 500 },
};

export interface RuntimeQueueNamesConfig {
  readonly playbooks: string;
  readonly interactive: string;
  readonly events: string;
}

export interface RuntimeRedisKeysConfig {
  readonly cancelChannel: string;
  readonly cancelFlagPrefix: string;
  readonly nodeHeartbeatPrefix: string;
}

export interface RuntimeQueueWorkerOptions {
  readonly redisUrl: string;
  readonly nodeId?: string;
  readonly maxConcurrency?: number;
  readonly interactiveMaxConcurrency?: number;
  readonly maxTimeoutMs?: number;
  readonly shutdownGraceMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly heartbeatTtlSeconds?: number;
  readonly lockDurationMs?: number;
  readonly stalledIntervalMs?: number;
  readonly queueNames?: Partial<RuntimeQueueNamesConfig>;
  readonly redisKeys?: Partial<RuntimeRedisKeysConfig>;
  readonly executePlaybook?: (
    request: PlaybookExecutionRequest,
    abortSignal?: AbortSignal,
  ) => Promise<PlaybookExecutionResult>;
  readonly onLog?: (
    level: "info" | "warn" | "error",
    message: string,
    data?: unknown,
  ) => void;
}

function createBullMqRedisConnection(
  redisUrl: string,
  role: "queue" | "worker",
  onError: (err: unknown) => void,
): Redis {
  const isWorker = role === "worker";
  const conn = new Redis(redisUrl, {
    maxRetriesPerRequest: isWorker ? null : 1,
    enableReadyCheck: !isWorker,
    commandTimeout: isWorker ? undefined : CONTROL_COMMAND_TIMEOUT_MS,
    connectTimeout: CONTROL_COMMAND_TIMEOUT_MS,
    retryStrategy(times) {
      return Math.min(times * 500, 10_000);
    },
  });
  conn.on("error", onError);
  return conn;
}

/**
 * Pull-based Runtime worker that consumes playbook and connector-test jobs from
 * Redis/BullMQ queues, enforces local concurrency caps (backpressure), listens
 * for live cancellation broadcasts, emits durable lifecycle events back to the
 * control plane, and publishes node capacity heartbeats.
 */
export class RuntimeQueueWorker {
  readonly capacity: RuntimeCapacityManager;
  readonly #redisUrl: string;
  readonly #maxTimeoutMs: number;
  readonly #shutdownGraceMs: number;
  readonly #heartbeatIntervalMs: number;
  readonly #heartbeatTtlSeconds: number;
  readonly #lockDurationMs: number;
  readonly #stalledIntervalMs: number;
  readonly #queueNames: RuntimeQueueNamesConfig;
  readonly #redisKeys: RuntimeRedisKeysConfig;
  readonly #executePlaybook: (
    request: PlaybookExecutionRequest,
    abortSignal?: AbortSignal,
  ) => Promise<PlaybookExecutionResult>;
  readonly #onLog?: RuntimeQueueWorkerOptions["onLog"];

  #controlConn?: Redis;
  #cancelSubConn?: Redis;
  #playbooksWorkerConn?: Redis;
  #interactiveWorkerConn?: Redis;
  #eventsQueue?: Queue<RuntimeExecutionEvent>;
  #playbooksWorker?: Worker<RuntimeTaskJobData, RuntimeTaskJobResult>;
  #interactiveWorker?: Worker<RuntimeTaskJobData, RuntimeTaskJobResult>;
  #heartbeatTimer?: NodeJS.Timeout;
  #started = false;
  #closing = false;

  constructor(options: RuntimeQueueWorkerOptions) {
    this.#redisUrl = options.redisUrl;
    this.#maxTimeoutMs = Math.max(
      1_000,
      Math.trunc(options.maxTimeoutMs ?? DEFAULT_RUNTIME_MAX_TIMEOUT_MS),
    );
    this.#shutdownGraceMs = Math.max(
      1_000,
      Math.trunc(options.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE_MS),
    );
    this.#heartbeatIntervalMs = Math.max(
      500,
      Math.trunc(options.heartbeatIntervalMs ?? RUNTIME_HEARTBEAT_INTERVAL_MS),
    );
    this.#heartbeatTtlSeconds = Math.max(
      3,
      Math.trunc(options.heartbeatTtlSeconds ?? RUNTIME_HEARTBEAT_TTL_SECONDS),
    );
    this.#lockDurationMs = Math.max(
      5_000,
      Math.trunc(options.lockDurationMs ?? DEFAULT_LOCK_DURATION_MS),
    );
    this.#stalledIntervalMs = Math.max(
      2_000,
      Math.trunc(options.stalledIntervalMs ?? DEFAULT_STALLED_INTERVAL_MS),
    );
    this.#queueNames = {
      playbooks: options.queueNames?.playbooks ?? RUNTIME_QUEUE_NAMES.playbooks,
      interactive:
        options.queueNames?.interactive ?? RUNTIME_QUEUE_NAMES.interactive,
      events: options.queueNames?.events ?? RUNTIME_QUEUE_NAMES.events,
    };
    this.#redisKeys = {
      cancelChannel:
        options.redisKeys?.cancelChannel ?? RUNTIME_REDIS_KEYS.cancelChannel,
      cancelFlagPrefix:
        options.redisKeys?.cancelFlagPrefix ??
        RUNTIME_REDIS_KEYS.cancelFlagPrefix,
      nodeHeartbeatPrefix:
        options.redisKeys?.nodeHeartbeatPrefix ??
        RUNTIME_REDIS_KEYS.nodeHeartbeatPrefix,
    };
    this.capacity = new RuntimeCapacityManager({
      nodeId: options.nodeId,
      maxConcurrency: normalizePositiveConcurrency(
        options.maxConcurrency,
        DEFAULT_RUNTIME_MAX_CONCURRENCY,
      ),
      interactiveMaxConcurrency: normalizePositiveConcurrency(
        options.interactiveMaxConcurrency,
        DEFAULT_RUNTIME_INTERACTIVE_CONCURRENCY,
      ),
    });
    this.#executePlaybook =
      options.executePlaybook ??
      ((req, signal) =>
        executePlaybookIsolated(req, signal, {
          maxTimeoutMs: this.#maxTimeoutMs,
        }));
    this.#onLog = options.onLog;
  }

  snapshot(): RuntimeNodeSnapshot {
    const snap = this.capacity.snapshot();
    return this.#closing ? { ...snap, status: "draining" } : snap;
  }

  isRedisReady(): boolean {
    return this.#controlConn?.status === "ready";
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;

    const logRedisError = (label: string) => (err: unknown) => {
      this.#onLog?.("warn", `Runtime Redis ${label} error`, {
        err: err instanceof Error ? err.message : String(err),
      });
    };

    this.#controlConn = createBullMqRedisConnection(
      this.#redisUrl,
      "queue",
      logRedisError("control"),
    );
    this.#cancelSubConn = createBullMqRedisConnection(
      this.#redisUrl,
      "worker",
      logRedisError("cancel-sub"),
    );
    this.#playbooksWorkerConn = createBullMqRedisConnection(
      this.#redisUrl,
      "worker",
      logRedisError("playbooks-worker"),
    );
    this.#interactiveWorkerConn = createBullMqRedisConnection(
      this.#redisUrl,
      "worker",
      logRedisError("interactive-worker"),
    );

    this.#cancelSubConn.on("message", (channel, message) => {
      if (channel !== this.#redisKeys.cancelChannel) return;
      const executionId = message.trim();
      if (!executionId) return;
      if (this.capacity.cancel(executionId)) {
        this.#onLog?.("info", "Cancelled active execution via broadcast", {
          executionId,
        });
      }
    });
    await this.#cancelSubConn.subscribe(this.#redisKeys.cancelChannel);

    this.#eventsQueue = new Queue<RuntimeExecutionEvent>(
      this.#queueNames.events,
      {
        connection: this.#controlConn,
      },
    );
    this.#eventsQueue.on("error", logRedisError("events-queue"));

    this.#playbooksWorker = this.#createTaskWorker(
      "playbooks",
      this.#queueNames.playbooks,
      this.#playbooksWorkerConn,
      this.capacity.maxConcurrency,
      logRedisError("playbooks-worker"),
    );

    this.#interactiveWorker = this.#createTaskWorker(
      "interactive",
      this.#queueNames.interactive,
      this.#interactiveWorkerConn,
      this.capacity.interactiveMaxConcurrency,
      logRedisError("interactive-worker"),
    );

    await this.#publishHeartbeat().catch((err) => {
      this.#onLog?.("warn", "Initial runtime heartbeat failed", {
        err: err instanceof Error ? err.message : String(err),
      });
    });

    this.#heartbeatTimer = setInterval(() => {
      void this.#publishHeartbeat().catch((err) => {
        this.#onLog?.("warn", "Runtime heartbeat failed", {
          err: err instanceof Error ? err.message : String(err),
        });
      });
    }, this.#heartbeatIntervalMs);
    this.#heartbeatTimer.unref();

    this.#onLog?.("info", "Runtime queue workers started", {
      nodeId: this.capacity.nodeId,
      maxConcurrency: this.capacity.maxConcurrency,
      interactiveMaxConcurrency: this.capacity.interactiveMaxConcurrency,
      queues: this.#queueNames,
    });
  }

  async #publishHeartbeat(overrideStatus?: "draining"): Promise<void> {
    if (!this.#controlConn) return;
    const key = `${this.#redisKeys.nodeHeartbeatPrefix}${this.capacity.nodeId}`;
    const snap = this.capacity.snapshot();
    const payload = JSON.stringify(
      overrideStatus ? { ...snap, status: overrideStatus } : snap,
    );
    await this.#controlConn.set(key, payload, "EX", this.#heartbeatTtlSeconds);
  }

  async #isCancelledBeforeStart(invocationId: string): Promise<boolean> {
    if (!this.#controlConn) return false;
    try {
      const flag = await this.#controlConn.get(
        `${this.#redisKeys.cancelFlagPrefix}${invocationId}`,
      );
      return flag !== null;
    } catch {
      return false;
    }
  }

  async #emitEvent(event: RuntimeExecutionEvent): Promise<void> {
    if (!this.#eventsQueue) return;
    // BullMQ forbids ":" in custom jobId values.
    const jobId = `${event.type}-${event.invocationId}`;
    await this.#eventsQueue.add(event.type, event, {
      ...EVENT_JOB_OPTS,
      jobId,
    });
  }

  #createTaskWorker(
    pool: RuntimePoolKind,
    queueName: string,
    connection: Redis,
    concurrency: number,
    onError: (err: unknown) => void,
  ): Worker<RuntimeTaskJobData, RuntimeTaskJobResult> {
    const worker = new Worker<RuntimeTaskJobData, RuntimeTaskJobResult>(
      queueName,
      async (job) => this.#processJob(job, pool),
      {
        connection,
        concurrency,
        lockDuration: this.#lockDurationMs,
        stalledInterval: this.#stalledIntervalMs,
        maxStalledCount: 1,
      },
    );
    worker.on("error", onError);
    return worker;
  }

  #buildFailureResult(
    request: PlaybookExecutionRequest,
    code: PlaybookExecutionErrorCode,
    message: string,
  ): PlaybookExecutionResult {
    return {
      invocationId: request.invocationId,
      ...(request.traceId ? { traceId: request.traceId } : {}),
      ok: false,
      output: null,
      logs: [],
      executor: EXECUTOR_INFO,
      durationMs: 0,
      error: { code, message },
    };
  }

  async #emitFinishedEvent(
    data: Extract<RuntimeTaskJobData, { kind: "playbook" }>,
    result: PlaybookExecutionResult,
  ): Promise<void> {
    if (!data.emitEvents) return;
    await this.#emitEvent({
      type: "finished",
      invocationId: data.request.invocationId,
      tenantId: data.request.tenantId,
      result,
      finishedAt: new Date().toISOString(),
    });
  }

  async #processConnectorTestJob(
    job: Job<RuntimeTaskJobData, RuntimeTaskJobResult>,
    data: Extract<RuntimeTaskJobData, { kind: "connector_test" }>,
  ): Promise<RuntimeTaskJobResult> {
    const slotId = job.id ?? `conn-test-${randomUUID()}`;
    if (await this.#isCancelledBeforeStart(slotId)) {
      return {
        ok: false,
        durationMs: 0,
        originCheck: "passed",
        message: "连接器测试已取消",
      };
    }
    const abortController = this.capacity.tryAcquire("interactive", slotId);
    if (!abortController) {
      return {
        ok: false,
        durationMs: 0,
        originCheck: "passed",
        message: "运行时节点正在停机或容量已满",
      };
    }
    try {
      return await executeHttpConnector(
        { config: data.config, params: data.params },
        abortController.signal,
      );
    } finally {
      this.capacity.release(slotId);
    }
  }

  async #processPlaybookJob(
    data: Extract<RuntimeTaskJobData, { kind: "playbook" }>,
    pool: RuntimePoolKind,
  ): Promise<PlaybookExecutionResult> {
    const { request } = data;
    const { invocationId } = request;

    if (await this.#isCancelledBeforeStart(invocationId)) {
      const abortedResult = this.#buildFailureResult(
        request,
        "ABORTED",
        "执行已取消",
      );
      await this.#emitFinishedEvent(data, abortedResult);
      return abortedResult;
    }

    const abortController = this.capacity.tryAcquire(pool, invocationId);
    if (!abortController) {
      throw new Error(
        `Runtime node ${this.capacity.nodeId} cannot acquire slot for ${invocationId}`,
      );
    }

    let result: PlaybookExecutionResult;
    try {
      const startedAt = new Date().toISOString();
      void this.#publishHeartbeat().catch(() => {});

      if (data.emitEvents) {
        await this.#emitEvent({
          type: "started",
          invocationId,
          tenantId: request.tenantId,
          executor: EXECUTOR_INFO,
          startedAt,
        });
      }

      // Re-check cancellation right after emitting started to narrow any race
      // between Redis Pub/Sub subscribe and cancel flag writes.
      if (await this.#isCancelledBeforeStart(invocationId)) {
        abortController.abort();
      }

      try {
        result = await this.#executePlaybook(request, abortController.signal);
      } catch (err) {
        result = this.#buildFailureResult(
          request,
          "RUNTIME_ERROR",
          err instanceof Error ? err.message : String(err),
        );
      }
    } finally {
      this.capacity.release(invocationId);
      void this.#publishHeartbeat().catch(() => {});
    }

    await this.#emitFinishedEvent(data, result);
    return result;
  }

  async #processJob(
    job: Job<RuntimeTaskJobData, RuntimeTaskJobResult>,
    pool: RuntimePoolKind,
  ): Promise<RuntimeTaskJobResult> {
    if (job.data.kind === "connector_test") {
      return this.#processConnectorTestJob(job, job.data);
    }
    return this.#processPlaybookJob(job.data, pool);
  }

  async close(): Promise<void> {
    if (this.#closing) return;
    this.#closing = true;

    if (this.#heartbeatTimer) {
      clearInterval(this.#heartbeatTimer);
      this.#heartbeatTimer = undefined;
    }

    // Stop BullMQ workers from fetching new jobs first so any job already popped
    // right before shutdown can still finish instead of failing tryAcquire().
    const workerClosePromise = Promise.allSettled([
      this.#playbooksWorker?.close(),
      this.#interactiveWorker?.close(),
    ]);
    void this.#publishHeartbeat("draining").catch(() => {});

    const graceTimer = setTimeout(() => {
      if (this.capacity.totalActiveCount > 0) {
        this.#onLog?.("warn", "Shutdown grace elapsed; aborting active tasks", {
          activeCount: this.capacity.totalActiveCount,
        });
        this.capacity.abortAll();
      }
    }, this.#shutdownGraceMs);
    graceTimer.unref();

    await workerClosePromise;
    clearTimeout(graceTimer);
    this.capacity.beginDrain();

    if (this.#controlConn) {
      const key = `${this.#redisKeys.nodeHeartbeatPrefix}${this.capacity.nodeId}`;
      await this.#controlConn.del(key).catch(() => {});
    }

    await this.#eventsQueue?.close().catch(() => {});
    await this.#cancelSubConn?.unsubscribe().catch(() => {});
    this.#cancelSubConn?.disconnect();
    this.#playbooksWorkerConn?.disconnect();
    this.#interactiveWorkerConn?.disconnect();
    this.#controlConn?.disconnect();

    this.#started = false;
    this.#closing = false;
  }
}
