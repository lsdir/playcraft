import { randomUUID } from "node:crypto";
import {
  DEFAULT_PLAYBOOK_TIMEOUT_MS,
  DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
  type HttpConnectorConfig,
  type PlaybookExecutionRequest,
  type PlaybookExecutionResult,
  type PlaybookRunnerCapabilities,
  type PlaybookRuntimeHealth,
  RUNTIME_CANCEL_FLAG_TTL_SECONDS,
  RUNTIME_QUEUE_NAMES,
  RUNTIME_REDIS_KEYS,
  type RuntimeConnectorTestResult,
  type RuntimeExecutionEvent,
  type RuntimeNodeSnapshot,
  type RuntimeTaskJobData,
  type RuntimeTaskJobResult,
} from "@pc/shared";
import { Queue, QueueEvents, Worker } from "bullmq";
import { Redis } from "ioredis";
import type {
  ConnectorRuntimeExecutor,
  PlaybookCancelOutcome,
  PlaybookExecutionPool,
  PlaybookRunOptions,
  PlaybookRunner,
  PlaybookRuntimeEventHandlers,
  PlaybookSubmitOptions,
} from "./runner.ts";

const DEFAULT_EVENTS_CONCURRENCY = 8;
const QUEUE_WAIT_GRACE_MS = 30_000;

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

export interface BullMqPlaybookRunnerOptions {
  readonly redisUrl: string;
  readonly maxTimeoutMs?: number;
  readonly eventsConcurrency?: number;
  readonly queueNames?: Partial<RuntimeQueueNamesConfig>;
  readonly redisKeys?: Partial<RuntimeRedisKeysConfig>;
  readonly onError?: (error: unknown, context: string) => void;
}

function createBullMqRedis(
  redisUrl: string,
  onError: (err: unknown) => void,
): Redis {
  const conn = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    retryStrategy(times) {
      return Math.min(times * 500, 10_000);
    },
  });
  conn.on("error", onError);
  return conn;
}

function resolvePool(
  request: PlaybookExecutionRequest,
  explicit?: PlaybookExecutionPool,
): PlaybookExecutionPool {
  if (explicit) return explicit;
  return (request.callDepth ?? 0) > 0 ? "interactive" : "playbooks";
}

/**
 * Decoupled pull-based runtime runner powered by Redis + BullMQ.
 *
 * - Enqueues top-level playbook runs into `pc-runtime-playbooks`.
 * - Enqueues nested child playbook calls and connector tests into
 *   `pc-runtime-interactive` to avoid parent-child capacity deadlocks.
 * - Consumes durable `started` / `finished` lifecycle events from
 *   `pc-runtime-events` across horizontally scaled API instances.
 * - Aggregates runtime node heartbeats from Redis for `/runtime/health`.
 */
export class BullMqPlaybookRunner
  implements PlaybookRunner, ConnectorRuntimeExecutor
{
  readonly capabilities: PlaybookRunnerCapabilities = {
    mode: "queue",
    isolationLevel: "container",
    supportsNetworkPolicy: true,
    supportsHardMemoryLimit: true,
  };

  readonly #redisUrl: string;
  readonly #maxTimeoutMs: number;
  readonly #eventsConcurrency: number;
  readonly #queueNames: RuntimeQueueNamesConfig;
  readonly #redisKeys: RuntimeRedisKeysConfig;
  readonly #onError?: (error: unknown, context: string) => void;

  #handlers: PlaybookRuntimeEventHandlers = {};
  #controlConn?: Redis;
  #eventsWorkerConn?: Redis;
  #playbooksEventsConn?: Redis;
  #interactiveEventsConn?: Redis;
  #playbooksQueue?: Queue<RuntimeTaskJobData, RuntimeTaskJobResult>;
  #interactiveQueue?: Queue<RuntimeTaskJobData, RuntimeTaskJobResult>;
  #playbooksQueueEvents?: QueueEvents;
  #interactiveQueueEvents?: QueueEvents;
  #eventsWorker?: Worker<RuntimeExecutionEvent>;
  #started = false;

  constructor(options: BullMqPlaybookRunnerOptions) {
    this.#redisUrl = options.redisUrl;
    this.#maxTimeoutMs = Math.max(
      1_000,
      Math.trunc(options.maxTimeoutMs ?? DEFAULT_RUNTIME_MAX_TIMEOUT_MS),
    );
    this.#eventsConcurrency = Math.max(
      1,
      Math.trunc(options.eventsConcurrency ?? DEFAULT_EVENTS_CONCURRENCY),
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
    this.#onError = options.onError;
  }

  setEventHandlers(handlers: PlaybookRuntimeEventHandlers): void {
    this.#handlers = handlers;
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;

    const reportError = (context: string) => (err: unknown) => {
      this.#onError?.(err, context);
    };

    this.#controlConn = createBullMqRedis(
      this.#redisUrl,
      reportError("BullMQ runtime control Redis error"),
    );
    this.#eventsWorkerConn = createBullMqRedis(
      this.#redisUrl,
      reportError("BullMQ runtime events worker Redis error"),
    );
    this.#playbooksEventsConn = createBullMqRedis(
      this.#redisUrl,
      reportError("BullMQ playbooks QueueEvents Redis error"),
    );
    this.#interactiveEventsConn = createBullMqRedis(
      this.#redisUrl,
      reportError("BullMQ interactive QueueEvents Redis error"),
    );

    this.#playbooksQueue = new Queue<RuntimeTaskJobData, RuntimeTaskJobResult>(
      this.#queueNames.playbooks,
      { connection: this.#controlConn },
    );
    this.#playbooksQueue.on(
      "error",
      reportError("BullMQ playbooks queue error"),
    );

    this.#interactiveQueue = new Queue<
      RuntimeTaskJobData,
      RuntimeTaskJobResult
    >(this.#queueNames.interactive, { connection: this.#controlConn });
    this.#interactiveQueue.on(
      "error",
      reportError("BullMQ interactive queue error"),
    );

    this.#playbooksQueueEvents = new QueueEvents(this.#queueNames.playbooks, {
      connection: this.#playbooksEventsConn,
    });
    this.#playbooksQueueEvents.on(
      "error",
      reportError("BullMQ playbooks QueueEvents error"),
    );
    this.#playbooksQueueEvents.on("failed", ({ jobId, failedReason }) => {
      void this.#handlers
        .onJobFailed?.(jobId, failedReason)
        .catch(reportError("Runtime job failed handler error"));
    });

    this.#interactiveQueueEvents = new QueueEvents(
      this.#queueNames.interactive,
      { connection: this.#interactiveEventsConn },
    );
    this.#interactiveQueueEvents.on(
      "error",
      reportError("BullMQ interactive QueueEvents error"),
    );
    this.#interactiveQueueEvents.on("failed", ({ jobId, failedReason }) => {
      void this.#handlers
        .onJobFailed?.(jobId, failedReason)
        .catch(reportError("Runtime interactive job failed handler error"));
    });

    this.#eventsWorker = new Worker<RuntimeExecutionEvent>(
      this.#queueNames.events,
      async (job) => {
        await this.#handlers.onExecutionEvent?.(job.data);
      },
      {
        connection: this.#eventsWorkerConn,
        concurrency: this.#eventsConcurrency,
      },
    );
    this.#eventsWorker.on(
      "error",
      reportError("BullMQ runtime events worker error"),
    );
  }

  #requireQueues() {
    if (
      !this.#playbooksQueue ||
      !this.#interactiveQueue ||
      !this.#playbooksQueueEvents ||
      !this.#interactiveQueueEvents ||
      !this.#controlConn
    ) {
      throw new Error("BullMqPlaybookRunner has not been started");
    }
    return {
      playbooksQueue: this.#playbooksQueue,
      interactiveQueue: this.#interactiveQueue,
      playbooksQueueEvents: this.#playbooksQueueEvents,
      interactiveQueueEvents: this.#interactiveQueueEvents,
      controlConn: this.#controlConn,
    };
  }

  async submit(
    request: PlaybookExecutionRequest,
    options?: PlaybookSubmitOptions,
  ): Promise<void> {
    const { playbooksQueue, interactiveQueue } = this.#requireQueues();
    const pool = resolvePool(request, options?.pool);
    const queue = pool === "interactive" ? interactiveQueue : playbooksQueue;

    await queue.add(
      "playbook",
      {
        kind: "playbook",
        request,
        emitEvents: true,
      },
      {
        jobId: request.invocationId,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: { age: 300 },
      },
    );
  }

  async run(
    request: PlaybookExecutionRequest,
    options?: PlaybookRunOptions,
  ): Promise<PlaybookExecutionResult> {
    const started = Date.now();
    const {
      playbooksQueue,
      interactiveQueue,
      playbooksQueueEvents,
      interactiveQueueEvents,
    } = this.#requireQueues();
    const pool = resolvePool(request, options?.pool);
    const queue = pool === "interactive" ? interactiveQueue : playbooksQueue;
    const queueEvents =
      pool === "interactive" ? interactiveQueueEvents : playbooksQueueEvents;

    if (options?.signal?.aborted) {
      return {
        invocationId: request.invocationId,
        ...(request.traceId ? { traceId: request.traceId } : {}),
        ok: false,
        output: null,
        logs: [],
        durationMs: 0,
        error: { code: "ABORTED", message: "执行已取消" },
      };
    }

    const job = await queue.add(
      "playbook",
      {
        kind: "playbook",
        request,
        emitEvents: options?.emitEvents ?? false,
      },
      {
        jobId: request.invocationId,
        attempts: 1,
        removeOnComplete: { age: 60 },
        removeOnFail: { age: 300 },
      },
    );

    await options?.onQueued?.();

    const rawTimeoutMs = Math.max(
      1_000,
      Math.min(
        this.#maxTimeoutMs,
        Math.trunc(request.timeoutMs || DEFAULT_PLAYBOOK_TIMEOUT_MS),
      ),
    );
    const waitTimeoutMs = rawTimeoutMs + QUEUE_WAIT_GRACE_MS;

    return this.#awaitJobResult<PlaybookExecutionResult>(
      job.waitUntilFinished(queueEvents, waitTimeoutMs),
      {
        signal: options?.signal,
        onAbort: () => void this.cancel(request.invocationId).catch(() => {}),
        onAbortedResult: () => ({
          invocationId: request.invocationId,
          ...(request.traceId ? { traceId: request.traceId } : {}),
          ok: false,
          output: null,
          logs: [],
          durationMs: Math.max(0, Date.now() - started),
          error: { code: "ABORTED", message: "执行已取消" },
        }),
        onErrorResult: (err) => {
          const message = err instanceof Error ? err.message : String(err);
          const isTimeout = /timed out/i.test(message);
          return {
            invocationId: request.invocationId,
            ...(request.traceId ? { traceId: request.traceId } : {}),
            ok: false,
            output: null,
            logs: [],
            durationMs: Math.max(0, Date.now() - started),
            error: {
              code: isTimeout ? "TIMEOUT" : "RUNNER_UNAVAILABLE",
              message: isTimeout
                ? "等待运行时执行超时，请检查 Runtime 容量或是否在线"
                : message || "运行时队列调用失败",
            },
          };
        },
      },
    );
  }

  async runConnectorTest(
    config: HttpConnectorConfig,
    params: Record<string, unknown>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<RuntimeConnectorTestResult> {
    const started = Date.now();
    const { interactiveQueue, interactiveQueueEvents } = this.#requireQueues();
    const jobId = `conn-test-${randomUUID()}`;
    const waitTimeoutMs = Math.min(
      this.#maxTimeoutMs,
      Math.max(5_000, (config.timeoutMs || 15_000) + 15_000),
    );

    const job = await interactiveQueue.add(
      "connector_test",
      {
        kind: "connector_test",
        config,
        params,
      },
      {
        jobId,
        attempts: 1,
        removeOnComplete: { age: 60 },
        removeOnFail: { age: 120 },
      },
    );

    return this.#awaitJobResult<RuntimeConnectorTestResult>(
      job.waitUntilFinished(interactiveQueueEvents, waitTimeoutMs),
      {
        signal: options?.signal,
        onAbort: () => void this.cancel(jobId).catch(() => {}),
        onAbortedResult: () => ({
          ok: false,
          durationMs: Math.max(0, Date.now() - started),
          originCheck: "passed",
          message: "连接器测试已取消",
        }),
        onErrorResult: (err) => ({
          ok: false,
          durationMs: Math.max(0, Date.now() - started),
          originCheck: "passed",
          message: err instanceof Error ? err.message : String(err),
        }),
      },
    );
  }

  async #awaitJobResult<T>(
    waitPromise: Promise<RuntimeTaskJobResult>,
    handlers: {
      signal?: AbortSignal;
      onAbort: () => void;
      onAbortedResult: () => T;
      onErrorResult: (err: unknown) => T;
    },
  ): Promise<T> {
    const { signal } = handlers;
    if (!signal) {
      try {
        return (await waitPromise) as T;
      } catch (err) {
        return handlers.onErrorResult(err);
      }
    }

    let onAbortListener: (() => void) | undefined;
    const abortPromise = new Promise<"aborted">((resolve) => {
      if (signal.aborted) {
        handlers.onAbort();
        resolve("aborted");
        return;
      }
      onAbortListener = () => {
        handlers.onAbort();
        resolve("aborted");
      };
      signal.addEventListener("abort", onAbortListener, { once: true });
    });

    try {
      const winner = await Promise.race([
        waitPromise.then(
          (value) => ({ status: "ok" as const, value }),
          (error) => ({ status: "err" as const, error }),
        ),
        abortPromise.then(() => ({ status: "aborted" as const })),
      ]);
      if (winner.status === "aborted") {
        // Prevent unhandled rejection if waitPromise settles later.
        void waitPromise.catch(() => {});
        return handlers.onAbortedResult();
      }
      if (winner.status === "err") {
        return handlers.onErrorResult(winner.error);
      }
      return winner.value as T;
    } finally {
      if (onAbortListener) {
        signal.removeEventListener("abort", onAbortListener);
      }
    }
  }

  async cancel(executionId: string): Promise<PlaybookCancelOutcome> {
    const { playbooksQueue, interactiveQueue, controlConn } =
      this.#requireQueues();

    // Persist a short-lived cancel flag first so any Runtime pulling this job
    // during the transition immediately observes cancellation before spawning.
    await controlConn.set(
      `${this.#redisKeys.cancelFlagPrefix}${executionId}`,
      "1",
      "EX",
      RUNTIME_CANCEL_FLAG_TTL_SECONDS,
    );

    let foundJob = false;
    for (const queue of [playbooksQueue, interactiveQueue]) {
      const job = await queue.getJob(executionId);
      if (!job) continue;
      foundJob = true;
      const state = await job.getState();
      if (
        state === "waiting" ||
        state === "delayed" ||
        state === "prioritized"
      ) {
        try {
          await job.remove();
          return "removed";
        } catch {
          // Job may have transitioned to active right before remove(); fall through to broadcast.
        }
      }
    }

    await controlConn.publish(this.#redisKeys.cancelChannel, executionId);
    return foundJob ? "signaled" : "not_found";
  }

  async #scanRuntimeNodes(controlConn: Redis): Promise<RuntimeNodeSnapshot[]> {
    const prefix = this.#redisKeys.nodeHeartbeatPrefix;
    const keys: string[] = [];
    let cursor = "0";
    do {
      const [nextCursor, batch] = await controlConn.scan(
        cursor,
        "MATCH",
        `${prefix}*`,
        "COUNT",
        100,
      );
      cursor = nextCursor;
      keys.push(...batch);
    } while (cursor !== "0");

    if (keys.length === 0) return [];
    const values = await controlConn.mget(...keys);
    const nodes: RuntimeNodeSnapshot[] = [];
    for (const raw of values) {
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as RuntimeNodeSnapshot;
        if (parsed && typeof parsed.nodeId === "string") {
          nodes.push(parsed);
        }
      } catch {
        // Ignore malformed heartbeat entry
      }
    }
    return nodes.sort((a, b) => a.nodeId.localeCompare(b.nodeId));
  }

  async healthCheck(): Promise<PlaybookRuntimeHealth> {
    if (!this.#started || !this.#controlConn) {
      return {
        ok: false,
        mode: "queue",
        detail: "运行时队列调度器尚未初始化",
      };
    }

    try {
      const { playbooksQueue, interactiveQueue, controlConn } =
        this.#requireQueues();
      const [nodes, primaryCounts, interactiveCounts] = await Promise.all([
        this.#scanRuntimeNodes(controlConn),
        playbooksQueue.getJobCounts("waiting", "delayed", "active"),
        interactiveQueue.getJobCounts("waiting", "delayed", "active"),
      ]);

      const activeNodes = nodes.filter((n) => n.status !== "draining");
      const totalSlots = activeNodes.reduce(
        (sum, n) => sum + n.maxConcurrency,
        0,
      );
      const activeSlots = activeNodes.reduce(
        (sum, n) => sum + n.activeCount,
        0,
      );
      const availableSlots = activeNodes.reduce(
        (sum, n) => sum + n.availableSlots,
        0,
      );
      const interactiveTotalSlots = activeNodes.reduce(
        (sum, n) => sum + n.interactiveMaxConcurrency,
        0,
      );
      const interactiveActiveSlots = activeNodes.reduce(
        (sum, n) => sum + n.interactiveActiveCount,
        0,
      );
      const queuedJobs =
        (primaryCounts.waiting ?? 0) + (primaryCounts.delayed ?? 0);
      const interactiveQueuedJobs =
        (interactiveCounts.waiting ?? 0) + (interactiveCounts.delayed ?? 0);

      const ok = activeNodes.length > 0;
      return {
        ok,
        mode: "queue",
        detail: ok
          ? `${activeNodes.length} 个运行时节点在线，主槽位 ${activeSlots}/${totalSlots}，排队 ${queuedJobs}`
          : "当前无在线运行时节点",
        capacity: {
          onlineNodes: activeNodes.length,
          totalSlots,
          activeSlots,
          availableSlots,
          queuedJobs,
          interactiveTotalSlots,
          interactiveActiveSlots,
          interactiveQueuedJobs,
        },
        nodes,
      };
    } catch (err) {
      return {
        ok: false,
        mode: "queue",
        detail: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async close(): Promise<void> {
    if (!this.#started) return;
    this.#started = false;
    await Promise.allSettled([
      this.#eventsWorker?.close(),
      this.#playbooksQueueEvents?.close(),
      this.#interactiveQueueEvents?.close(),
      this.#playbooksQueue?.close(),
      this.#interactiveQueue?.close(),
    ]);
    this.#eventsWorkerConn?.disconnect();
    this.#playbooksEventsConn?.disconnect();
    this.#interactiveEventsConn?.disconnect();
    this.#controlConn?.disconnect();
  }
}
