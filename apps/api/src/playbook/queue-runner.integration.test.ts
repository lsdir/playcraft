import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { isPlaybookExecutionTerminal } from "@pc/shared";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executePlaybookIsolated } from "../../../runtime/src/executor.ts";
import { RuntimeQueueWorker } from "../../../runtime/src/queue-worker.ts";
import { InMemoryPlaybookExecutionRepository } from "./execution-repository.ts";
import { InMemoryPlaybookRepository } from "./in-memory-repository.ts";
import { BullMqPlaybookRunner } from "./queue-runner.ts";
import { PlaybookService } from "./service.ts";

const REDIS_URL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

async function canReachRedis(url: string): Promise<boolean> {
  const probe = new Redis(url, {
    maxRetriesPerRequest: 1,
    connectTimeout: 1_500,
    retryStrategy: () => null,
  });
  probe.on("error", () => {});
  try {
    const res = await probe.ping();
    return res === "PONG";
  } catch {
    return false;
  } finally {
    probe.disconnect();
  }
}

const redisAvailable = await canReachRedis(REDIS_URL);
if (process.env.CI === "true" && !redisAvailable) {
  throw new Error(
    `Redis is required for integration tests in CI (${REDIS_URL})`,
  );
}

describe.skipIf(!redisAvailable)(
  "BullMqPlaybookRunner <-> RuntimeQueueWorker real Redis integration",
  () => {
    const suffix = randomUUID().slice(0, 8);
    const queueNames = {
      playbooks: `pc-test-playbooks-${suffix}`,
      interactive: `pc-test-interactive-${suffix}`,
      events: `pc-test-events-${suffix}`,
    };
    const redisKeys = {
      cancelChannel: `pc:test:cancel:${suffix}`,
      cancelFlagPrefix: `pc:test:cancel:${suffix}:`,
      nodeHeartbeatPrefix: `pc:test:nodes:${suffix}:`,
    };

    let runner: BullMqPlaybookRunner;
    let worker: RuntimeQueueWorker;
    let executionRepo: InMemoryPlaybookExecutionRepository;
    let playbookService: PlaybookService;
    let playbookId = "";
    let peakActiveObserved = 0;

    const mockUpstream = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, echo: url.searchParams.get("q") }));
    });
    let upstreamUrl = "";

    beforeAll(async () => {
      await new Promise<void>((resolve) =>
        mockUpstream.listen(0, "127.0.0.1", () => resolve()),
      );
      const addr = mockUpstream.address() as AddressInfo;
      upstreamUrl = `http://127.0.0.1:${addr.port}`;

      const playbookRepo = new InMemoryPlaybookRepository();
      executionRepo = new InMemoryPlaybookExecutionRepository();
      runner = new BullMqPlaybookRunner({
        redisUrl: REDIS_URL,
        queueNames,
        redisKeys,
      });
      playbookService = new PlaybookService(
        playbookRepo,
        undefined,
        runner,
        undefined,
        executionRepo,
      );

      worker = new RuntimeQueueWorker({
        redisUrl: REDIS_URL,
        nodeId: `test-node-${suffix}`,
        maxConcurrency: 2,
        interactiveMaxConcurrency: 2,
        heartbeatIntervalMs: 1_000,
        heartbeatTtlSeconds: 10,
        queueNames,
        redisKeys,
        async executePlaybook(req, signal) {
          peakActiveObserved = Math.max(
            peakActiveObserved,
            worker.capacity.activePrimaryCount,
          );
          return executePlaybookIsolated(req, signal);
        },
      });

      await runner.start();
      await worker.start();

      const created = await playbookService.createPlaybook("t1", "admin", {
        code: "redis-async-pb",
        name: "Redis 异步解耦测试剧本",
      });
      playbookId = created.id;
    }, 20_000);

    afterAll(async () => {
      await worker.close();
      await runner.close();
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
      const cleanup = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 });
      try {
        for (const pattern of [
          `bull:pc-test-*-${suffix}*`,
          `pc:test:*${suffix}*`,
        ]) {
          let cursor = "0";
          do {
            const [next, keys] = await cleanup.scan(
              cursor,
              "MATCH",
              pattern,
              "COUNT",
              200,
            );
            cursor = next;
            if (keys.length > 0) await cleanup.del(...keys);
          } while (cursor !== "0");
        }
      } finally {
        cleanup.disconnect();
      }
    }, 20_000);

    async function waitForTerminal(executionId: string, timeoutMs = 15_000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const detail = await executionRepo.findById("t1", executionId);
        if (detail && isPlaybookExecutionTerminal(detail.status)) {
          return detail;
        }
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`Timed out waiting for ${executionId}`);
    }

    it("reports live online runtime node and capacity via healthCheck", async () => {
      const health = await playbookService.runtimeHealth();
      expect(health.ok).toBe(true);
      expect(health.mode).toBe("queue");
      expect(health.capacity?.onlineNodes).toBe(1);
      expect(health.capacity?.totalSlots).toBe(2);
      expect(health.nodes?.[0]?.nodeId).toBe(`test-node-${suffix}`);
    });

    it("enforces maxConcurrency=2 backpressure across 5 real isolated child processes", async () => {
      peakActiveObserved = 0;
      await playbookService.updateDraft("t1", playbookId, "admin", {
        develop: {
          code: `
export async function execute(input: { n: number }) {
  await new Promise((r) => setTimeout(r, 250));
  return { doubled: input.n * 2 };
}
`,
        },
      });

      const submissions = await Promise.all(
        [1, 2, 3, 4, 5].map((n) =>
          playbookService.submitPlaybookInvocation("t1", playbookId, {
            useDraft: true,
            input: { n },
            timeoutMs: 10_000,
            actorUsername: "admin",
          }),
        ),
      );

      expect(submissions.every((s) => s.status === "pending")).toBe(true);

      const results = await Promise.all(
        submissions.map((s) => waitForTerminal(s.executionId, 20_000)),
      );

      expect(peakActiveObserved).toBeLessThanOrEqual(2);
      expect(peakActiveObserved).toBeGreaterThanOrEqual(1);
      expect(results.every((r) => r.status === "succeeded")).toBe(true);
      expect(results.map((r) => r.output)).toEqual([
        { doubled: 2 },
        { doubled: 4 },
        { doubled: 6 },
        { doubled: 8 },
        { doubled: 10 },
      ]);
      expect(results.every((r) => r.startedAt !== null)).toBe(true);
    }, 25_000);

    it("cancels an in-flight isolated child process via Redis Pub/Sub (running -> cancelling -> cancelled)", async () => {
      await playbookService.updateDraft("t1", playbookId, "admin", {
        develop: {
          code: `
export async function execute() {
  await new Promise((r) => setTimeout(r, 15_000));
  return { finished: true };
}
`,
        },
      });

      const accepted = await playbookService.submitPlaybookInvocation(
        "t1",
        playbookId,
        {
          useDraft: true,
          input: {},
          timeoutMs: 20_000,
          actorUsername: "admin",
        },
      );

      // Wait until runtime actually starts executing the job
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const cur = await executionRepo.findById("t1", accepted.executionId);
        if (cur?.status === "running") break;
        await new Promise((r) => setTimeout(r, 40));
      }

      const afterCancel = await playbookService.cancelExecution(
        "t1",
        accepted.executionId,
        { playbookId },
      );
      expect(["cancelling", "cancelled"]).toContain(afterCancel.status);

      const settled = await waitForTerminal(accepted.executionId, 10_000);
      expect(settled.status).toBe("cancelled");
      expect(settled.errorCode).toBe("ABORTED");
      expect(worker.capacity.activePrimaryCount).toBe(0);
    }, 20_000);

    it("dispatches connector-test over the interactive queue without direct HTTP to runtime", async () => {
      const testRes = await runner.runConnectorTest(
        {
          method: "GET",
          url: `${upstreamUrl}/ping`,
          headers: [],
          query: [{ key: "q", value: "{{msg}}", enabled: true }],
          bodyType: "none",
          body: "",
          timeoutMs: 5_000,
        },
        { msg: "from-queue" },
      );

      expect(testRes.ok).toBe(true);
      expect(testRes.status).toBe(200);
      expect(testRes.body).toEqual({ ok: true, echo: "from-queue" });
    }, 15_000);
  },
);
