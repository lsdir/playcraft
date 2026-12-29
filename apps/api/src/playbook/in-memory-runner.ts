import type {
  HttpConnectorConfig,
  PlaybookExecutionRequest,
  PlaybookExecutionResult,
  PlaybookExecutorInfo,
  PlaybookRunnerCapabilities,
  PlaybookRuntimeHealth,
  RuntimeConnectorTestResult,
} from "@pc/shared";
import type {
  ConnectorRuntimeExecutor,
  PlaybookCancelOutcome,
  PlaybookExecutionPool,
  PlaybookRunOptions,
  PlaybookRunner,
  PlaybookRuntimeEventHandlers,
  PlaybookSubmitOptions,
} from "./runner.ts";

interface QueuedTask {
  readonly request: PlaybookExecutionRequest;
  readonly pool: PlaybookExecutionPool;
  readonly emitEvents: boolean;
  readonly resolve?: (result: PlaybookExecutionResult) => void;
}

export interface InMemoryPlaybookRunnerOptions {
  readonly maxConcurrency?: number;
  readonly interactiveMaxConcurrency?: number;
  readonly executor?: PlaybookExecutorInfo;
  readonly execute: (
    request: PlaybookExecutionRequest,
    signal: AbortSignal,
  ) => Promise<PlaybookExecutionResult>;
  readonly executeConnectorTest?: (
    config: HttpConnectorConfig,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ) => Promise<RuntimeConnectorTestResult>;
}

/**
 * Pure in-memory pull runner implementing the same async queue + capacity cap
 * + cancellation + lifecycle event semantics as `BullMqPlaybookRunner`,
 * allowing deterministic unit and route tests without requiring Redis.
 */
export class InMemoryPlaybookRunner
  implements PlaybookRunner, ConnectorRuntimeExecutor
{
  readonly capabilities: PlaybookRunnerCapabilities = {
    mode: "queue",
    isolationLevel: "process",
    supportsNetworkPolicy: false,
    supportsHardMemoryLimit: false,
  };

  readonly #maxConcurrency: number;
  readonly #interactiveMaxConcurrency: number;
  readonly #executor: PlaybookExecutorInfo;
  readonly #execute: InMemoryPlaybookRunnerOptions["execute"];
  readonly #executeConnectorTest?: InMemoryPlaybookRunnerOptions["executeConnectorTest"];
  readonly #queues: Record<PlaybookExecutionPool, QueuedTask[]> = {
    playbooks: [],
    interactive: [],
  };
  readonly #activeCounts: Record<PlaybookExecutionPool, number> = {
    playbooks: 0,
    interactive: 0,
  };
  readonly #activeControllers = new Map<string, AbortController>();
  #handlers: PlaybookRuntimeEventHandlers = {};

  constructor(options: InMemoryPlaybookRunnerOptions) {
    this.#maxConcurrency = Math.max(1, options.maxConcurrency ?? 20);
    this.#interactiveMaxConcurrency = Math.max(
      1,
      options.interactiveMaxConcurrency ?? 20,
    );
    this.#executor = options.executor ?? { hostname: "in-memory-runtime" };
    this.#execute = options.execute;
    this.#executeConnectorTest = options.executeConnectorTest;
  }

  setEventHandlers(handlers: PlaybookRuntimeEventHandlers): void {
    this.#handlers = handlers;
  }

  #poolLimit(pool: PlaybookExecutionPool): number {
    return pool === "interactive"
      ? this.#interactiveMaxConcurrency
      : this.#maxConcurrency;
  }

  async submit(
    request: PlaybookExecutionRequest,
    options?: PlaybookSubmitOptions,
  ): Promise<void> {
    const pool =
      options?.pool ??
      ((request.callDepth ?? 0) > 0 ? "interactive" : "playbooks");
    this.#queues[pool].push({ request, pool, emitEvents: true });
    queueMicrotask(() => this.#drain(pool));
  }

  async run(
    request: PlaybookExecutionRequest,
    options?: PlaybookRunOptions,
  ): Promise<PlaybookExecutionResult> {
    const pool =
      options?.pool ??
      ((request.callDepth ?? 0) > 0 ? "interactive" : "playbooks");
    if (options?.signal?.aborted) {
      return {
        invocationId: request.invocationId,
        ...(request.traceId ? { traceId: request.traceId } : {}),
        ok: false,
        output: null,
        logs: [],
        executor: this.#executor,
        durationMs: 0,
        error: { code: "ABORTED", message: "执行已取消" },
      };
    }

    return new Promise<PlaybookExecutionResult>((resolve) => {
      const task: QueuedTask = {
        request,
        pool,
        emitEvents: options?.emitEvents ?? false,
        resolve,
      };
      this.#queues[pool].push(task);

      const onAbort = () => {
        void this.cancel(request.invocationId);
      };
      options?.signal?.addEventListener("abort", onAbort, { once: true });

      void Promise.resolve(options?.onQueued?.()).finally(() => {
        queueMicrotask(() => this.#drain(pool));
      });
    });
  }

  async cancel(executionId: string): Promise<PlaybookCancelOutcome> {
    for (const pool of ["playbooks", "interactive"] as const) {
      const idx = this.#queues[pool].findIndex(
        (t) => t.request.invocationId === executionId,
      );
      if (idx !== -1) {
        const [removed] = this.#queues[pool].splice(idx, 1);
        removed?.resolve?.({
          invocationId: executionId,
          ...(removed.request.traceId
            ? { traceId: removed.request.traceId }
            : {}),
          ok: false,
          output: null,
          logs: [],
          executor: this.#executor,
          durationMs: 0,
          error: { code: "ABORTED", message: "执行已取消" },
        });
        return "removed";
      }
    }

    const active = this.#activeControllers.get(executionId);
    if (active) {
      active.abort();
      return "signaled";
    }
    return "not_found";
  }

  async runConnectorTest(
    config: HttpConnectorConfig,
    params: Record<string, unknown>,
    options?: { readonly signal?: AbortSignal },
  ): Promise<RuntimeConnectorTestResult> {
    if (!this.#executeConnectorTest) {
      return {
        ok: false,
        durationMs: 0,
        originCheck: "passed",
        message: "测试环境未配置连接器执行器",
      };
    }
    return this.#executeConnectorTest(config, params, options?.signal);
  }

  async healthCheck(): Promise<PlaybookRuntimeHealth> {
    const now = new Date().toISOString();
    const activeSlots = this.#activeCounts.playbooks;
    const totalSlots = this.#maxConcurrency;
    return {
      ok: true,
      mode: "queue",
      detail: `1 个运行时节点在线，主槽位 ${activeSlots}/${totalSlots}，排队 ${this.#queues.playbooks.length}`,
      capacity: {
        onlineNodes: 1,
        totalSlots,
        activeSlots,
        availableSlots: Math.max(0, totalSlots - activeSlots),
        queuedJobs: this.#queues.playbooks.length,
        interactiveTotalSlots: this.#interactiveMaxConcurrency,
        interactiveActiveSlots: this.#activeCounts.interactive,
        interactiveQueuedJobs: this.#queues.interactive.length,
      },
      nodes: [
        {
          nodeId: "in-memory-1",
          hostname: this.#executor.hostname,
          maxConcurrency: totalSlots,
          activeCount: activeSlots,
          availableSlots: Math.max(0, totalSlots - activeSlots),
          interactiveMaxConcurrency: this.#interactiveMaxConcurrency,
          interactiveActiveCount: this.#activeCounts.interactive,
          status: activeSlots >= totalSlots ? "saturated" : "ready",
          startedAt: now,
          updatedAt: now,
        },
      ],
    };
  }

  #drain(pool: PlaybookExecutionPool): void {
    while (
      this.#activeCounts[pool] < this.#poolLimit(pool) &&
      this.#queues[pool].length > 0
    ) {
      const next = this.#queues[pool].shift();
      if (!next) break;
      void this.#runTask(next);
    }
  }

  async #runTask(task: QueuedTask): Promise<void> {
    const { request, pool, emitEvents, resolve } = task;
    const controller = new AbortController();
    this.#activeCounts[pool] += 1;
    this.#activeControllers.set(request.invocationId, controller);

    if (emitEvents) {
      await this.#handlers.onExecutionEvent?.({
        type: "started",
        invocationId: request.invocationId,
        tenantId: request.tenantId,
        executor: this.#executor,
        startedAt: new Date().toISOString(),
      });
    }

    let result: PlaybookExecutionResult;
    try {
      result = await this.#execute(request, controller.signal);
    } catch (err) {
      result = {
        invocationId: request.invocationId,
        ...(request.traceId ? { traceId: request.traceId } : {}),
        ok: false,
        output: null,
        logs: [],
        executor: this.#executor,
        durationMs: 0,
        error: {
          code: "RUNTIME_ERROR",
          message: err instanceof Error ? err.message : String(err),
        },
      };
    } finally {
      this.#activeControllers.delete(request.invocationId);
      this.#activeCounts[pool] = Math.max(0, this.#activeCounts[pool] - 1);
      this.#drain(pool);
    }

    if (emitEvents) {
      await this.#handlers.onExecutionEvent?.({
        type: "finished",
        invocationId: request.invocationId,
        tenantId: request.tenantId,
        result,
        finishedAt: new Date().toISOString(),
      });
    }

    resolve?.(result);
  }
}
