import type {
  CronScheduleConfig,
  IntervalScheduleConfig,
  JobTriggerType,
  OnceScheduleConfig,
  ScheduledJobItem,
} from "@af/shared";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";

export interface JobDispatchPayload {
  readonly jobId?: string;
  readonly jobCode: string;
  readonly triggerType: JobTriggerType;
  readonly payload?: Record<string, unknown>;
}

export type JobDispatchExecutor = (
  dispatch: JobDispatchPayload,
) => Promise<void>;

export interface JobScheduler {
  start(
    executor: JobDispatchExecutor,
    onReady?: () => Promise<void>,
  ): Promise<void>;
  syncJob(job: ScheduledJobItem): Promise<void>;
  getNextRunTimes(
    jobs: readonly ScheduledJobItem[],
  ): Promise<Map<string, string | null>>;
  triggerNow(
    job: ScheduledJobItem,
    payload?: Record<string, unknown>,
  ): Promise<void>;
  scheduleOnce(
    jobCode: string,
    delayMs: number,
    payload?: Record<string, unknown>,
  ): Promise<void>;
  close(): Promise<void>;
}

export interface BullMqJobSchedulerOptions {
  readonly redisUrl: string;
  readonly queueName?: string;
  readonly concurrency?: number;
  readonly onError?: (error: unknown, context: string) => void;
}

const DEFAULT_QUEUE_NAME = "af-scheduled-jobs";
const DEFAULT_CONCURRENCY = 4;
const QUEUE_COMMAND_TIMEOUT_MS = 5_000;
const DEFAULT_JOB_OPTS = {
  removeOnComplete: 50,
  removeOnFail: 100,
} as const;

export class BullMqJobScheduler implements JobScheduler {
  readonly #redisUrl: string;
  readonly #queueName: string;
  readonly #concurrency: number;
  readonly #onError?: (error: unknown, context: string) => void;
  #queueConnection?: Redis;
  #workerConnection?: Redis;
  #queue?: Queue<JobDispatchPayload>;
  #worker?: Worker<JobDispatchPayload>;
  #queueConnectedOnce = false;
  #needsReconnectSync = false;

  constructor(options: BullMqJobSchedulerOptions) {
    this.#redisUrl = options.redisUrl;
    this.#queueName = options.queueName ?? DEFAULT_QUEUE_NAME;
    this.#concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
    this.#onError = options.onError;
  }

  async start(
    executor: JobDispatchExecutor,
    onReady?: () => Promise<void>,
  ): Promise<void> {
    if (this.#queue && this.#worker) return;

    this.#queueConnection = this.#createRedisConnection("queue", {
      onReady: () => {
        if (!this.#queueConnectedOnce) {
          this.#queueConnectedOnce = true;
          if (!this.#needsReconnectSync) return;
        }
        this.#needsReconnectSync = false;
        void onReady?.().catch((error) => {
          this.#needsReconnectSync = true;
          this.#onError?.(error, "BullMQ reconnect resync error");
        });
      },
      onDisconnect: () => {
        this.#needsReconnectSync = true;
      },
    });
    this.#workerConnection = this.#createRedisConnection("worker");

    this.#queue = new Queue<JobDispatchPayload>(this.#queueName, {
      connection: this.#queueConnection,
    });
    this.#queue.on("error", (error) => {
      this.#onError?.(error, "BullMQ queue error");
    });

    this.#worker = new Worker<JobDispatchPayload>(
      this.#queueName,
      async (job) => {
        await executor(job.data);
      },
      {
        connection: this.#workerConnection,
        concurrency: this.#concurrency,
      },
    );
    this.#worker.on("error", (error) => {
      this.#onError?.(error, "BullMQ worker error");
    });
  }

  async syncJob(job: ScheduledJobItem): Promise<void> {
    const queue = this.#requireQueue();

    if (!job.enabled) {
      await queue.removeJobScheduler(job.code);
      await this.#removeOnceJob(queue, job.code);
      return;
    }

    const baseData: JobDispatchPayload = {
      jobId: job.id,
      jobCode: job.code,
      triggerType: "scheduled",
    };

    if (job.scheduleType === "once") {
      await queue.removeJobScheduler(job.code);
      await this.#removeOnceJob(queue, job.code);
      const cfg = job.scheduleConfig as OnceScheduleConfig;
      const delay = Math.max(0, Date.parse(cfg.runAt) - Date.now());
      await queue.add(job.code, baseData, {
        ...DEFAULT_JOB_OPTS,
        delay,
        jobId: buildOnceJobId(job.code),
      });
      return;
    }

    await this.#removeOnceJob(queue, job.code);

    const repeatOpts =
      job.scheduleType === "cron"
        ? {
            pattern: (job.scheduleConfig as CronScheduleConfig).pattern,
            tz: (job.scheduleConfig as CronScheduleConfig).timezone,
          }
        : { every: (job.scheduleConfig as IntervalScheduleConfig).everyMs };

    await queue.upsertJobScheduler(job.code, repeatOpts, {
      name: job.code,
      data: baseData,
      opts: DEFAULT_JOB_OPTS,
    });
  }

  async getNextRunTimes(
    jobs: readonly ScheduledJobItem[],
  ): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    if (!this.#queue || jobs.length === 0) return result;

    try {
      const schedulers = await this.#queue.getJobSchedulers();
      const nextByKey = new Map<string, number>();
      for (const scheduler of schedulers) {
        if (
          typeof scheduler.next === "number" &&
          Number.isFinite(scheduler.next)
        ) {
          nextByKey.set(scheduler.key, scheduler.next);
        }
      }

      for (const job of jobs) {
        if (!job.enabled) {
          result.set(job.code, null);
          continue;
        }
        if (job.scheduleType === "once") {
          const cfg = job.scheduleConfig as OnceScheduleConfig;
          const delayed = await this.#queue.getJob(buildOnceJobId(job.code));
          if (delayed && typeof delayed.timestamp === "number") {
            result.set(
              job.code,
              new Date(delayed.timestamp + (delayed.delay ?? 0)).toISOString(),
            );
          } else {
            result.set(job.code, cfg.runAt);
          }
          continue;
        }
        const nextMs = nextByKey.get(job.code);
        result.set(
          job.code,
          nextMs !== undefined ? new Date(nextMs).toISOString() : null,
        );
      }
    } catch (error) {
      this.#onError?.(error, "Failed to query BullMQ next run times");
    }

    return result;
  }

  async triggerNow(
    job: ScheduledJobItem,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    const queue = this.#requireQueue();
    await queue.add(
      job.code,
      {
        jobId: job.id,
        jobCode: job.code,
        triggerType: "manual",
        payload,
      },
      DEFAULT_JOB_OPTS,
    );
  }

  async scheduleOnce(
    jobCode: string,
    delayMs: number,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    const queue = this.#requireQueue();
    await queue.add(
      jobCode,
      {
        jobCode,
        triggerType: "scheduled",
        payload,
      },
      {
        ...DEFAULT_JOB_OPTS,
        delay: Math.max(0, Math.trunc(delayMs)),
      },
    );
  }

  async close(): Promise<void> {
    if (this.#worker) {
      await this.#worker.close();
      this.#worker = undefined;
    }
    if (this.#queue) {
      await this.#queue.close();
      this.#queue = undefined;
    }
    this.#workerConnection?.disconnect();
    this.#queueConnection?.disconnect();
    this.#workerConnection = undefined;
    this.#queueConnection = undefined;
  }

  #createRedisConnection(
    role: "queue" | "worker",
    hooks?: { onReady?: () => void; onDisconnect?: () => void },
  ): Redis {
    let errorLogged = false;
    const isWorker = role === "worker";
    const conn = new Redis(this.#redisUrl, {
      maxRetriesPerRequest: isWorker ? null : 1,
      enableReadyCheck: !isWorker,
      commandTimeout: isWorker ? undefined : QUEUE_COMMAND_TIMEOUT_MS,
      connectTimeout: QUEUE_COMMAND_TIMEOUT_MS,
      retryStrategy(times) {
        return Math.min(times * 500, 10_000);
      },
    });
    conn.on("error", (error) => {
      hooks?.onDisconnect?.();
      if (!errorLogged) {
        errorLogged = true;
        this.#onError?.(error, `BullMQ ${role} Redis connection error`);
      }
    });
    conn.on("ready", () => {
      errorLogged = false;
      hooks?.onReady?.();
    });
    return conn;
  }

  async #removeOnceJob(
    queue: Queue<JobDispatchPayload>,
    jobCode: string,
  ): Promise<void> {
    const existingOnce = await queue.getJob(buildOnceJobId(jobCode));
    if (!existingOnce) return;

    const state = await existingOnce.getState();
    if (state === "active") return;

    try {
      await existingOnce.remove();
    } catch (error) {
      if (error instanceof Error && /locked/i.test(error.message)) {
        return;
      }
      throw error;
    }
  }

  #requireQueue(): Queue<JobDispatchPayload> {
    if (!this.#queue) {
      throw new Error("BullMqJobScheduler has not been started");
    }
    return this.#queue;
  }
}

export function buildOnceJobId(jobCode: string): string {
  return `once__${jobCode.replaceAll(":", "_")}`;
}

/**
 * In-memory test double for unit and route integration tests only.
 * Production code must use BullMqJobScheduler.
 */
export class InMemoryJobScheduler implements JobScheduler {
  readonly syncedJobs = new Map<string, ScheduledJobItem>();
  readonly delayedDispatches: Array<{
    jobCode: string;
    delayMs: number;
    payload?: Record<string, unknown>;
  }> = [];
  #executor?: JobDispatchExecutor;

  async start(executor: JobDispatchExecutor): Promise<void> {
    this.#executor = executor;
  }

  async syncJob(job: ScheduledJobItem): Promise<void> {
    if (job.enabled) {
      this.syncedJobs.set(job.code, job);
    } else {
      this.syncedJobs.delete(job.code);
    }
  }

  async getNextRunTimes(
    jobs: readonly ScheduledJobItem[],
  ): Promise<Map<string, string | null>> {
    const result = new Map<string, string | null>();
    for (const job of jobs) {
      if (!job.enabled || !this.syncedJobs.has(job.code)) {
        result.set(job.code, null);
        continue;
      }
      if (job.scheduleType === "once") {
        result.set(job.code, (job.scheduleConfig as OnceScheduleConfig).runAt);
      } else if (job.scheduleType === "interval") {
        const ms = (job.scheduleConfig as IntervalScheduleConfig).everyMs;
        result.set(job.code, new Date(Date.now() + ms).toISOString());
      } else {
        result.set(job.code, new Date(Date.now() + 60_000).toISOString());
      }
    }
    return result;
  }

  async triggerNow(
    job: ScheduledJobItem,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    if (!this.#executor) {
      throw new Error("InMemoryJobScheduler has not been started");
    }
    await this.#executor({
      jobId: job.id,
      jobCode: job.code,
      triggerType: "manual",
      payload,
    });
  }

  async scheduleOnce(
    jobCode: string,
    delayMs: number,
    payload?: Record<string, unknown>,
  ): Promise<void> {
    this.delayedDispatches.push({ jobCode, delayMs, payload });
  }

  async runScheduled(job: ScheduledJobItem): Promise<void> {
    if (!this.#executor) {
      throw new Error("InMemoryJobScheduler has not been started");
    }
    await this.#executor({
      jobId: job.id,
      jobCode: job.code,
      triggerType: "scheduled",
    });
  }

  async close(): Promise<void> {
    this.#executor = undefined;
  }
}
