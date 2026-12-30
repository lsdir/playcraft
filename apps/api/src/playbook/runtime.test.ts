import type { AddressInfo } from "node:net";
import type { PlaybookExecutionResult } from "@pc/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RuntimeCapacityManager } from "../../../runtime/src/capacity.ts";
import { executePlaybookIsolated } from "../../../runtime/src/executor.ts";
import { createRuntimeHealthServer } from "../../../runtime/src/server.ts";
import { InMemoryPlaybookExecutionRepository } from "./execution-repository.ts";
import { InMemoryPlaybookRepository } from "./in-memory-repository.ts";
import { InMemoryPlaybookRunner } from "./in-memory-runner.ts";
import { PlaybookService } from "./service.ts";

describe("isolated playbook executor & runtime health probe", () => {
  const capacity = new RuntimeCapacityManager({
    nodeId: "runtime-probe-test",
    maxConcurrency: 20,
  });
  const server = createRuntimeHealthServer({
    getSnapshot: () => capacity.snapshot(),
    isHealthy: () => true,
  });
  let baseUrl = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it("exposes GET /health with queue mode and capacity snapshot and removes POST /invoke", async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    const body = (await healthRes.json()) as {
      ok: boolean;
      mode: string;
      capacity: { totalSlots: number; availableSlots: number };
    };
    expect(body.ok).toBe(true);
    expect(body.mode).toBe("queue");
    expect(body.capacity.totalSlots).toBe(20);
    expect(body.capacity.availableSlots).toBe(20);

    const pushInvokeRes = await fetch(`${baseUrl}/invoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(pushInvokeRes.status).toBe(404);

    const pushConnRes = await fetch(`${baseUrl}/connector-test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(pushConnRes.status).toBe(404);
  });

  it("executes erasable TypeScript and captures ctx.log + console.log", async () => {
    const result = await executePlaybookIsolated({
      invocationId: "inv-ok",
      tenantId: "t1",
      sourceCode: `
export interface Input { a: number; b: number; }
export async function execute(input: Input, ctx: { log: (l: string, m: string) => void }) {
  ctx.log("info", "adding numbers");
  console.log("sum computed");
  return { sum: input.a + input.b };
}
`,
      input: { a: 2, b: 3 },
      timeoutMs: 5_000,
    });
    expect(result.ok).toBe(true);
    expect(result.output).toEqual({ sum: 5 });
    expect(result.logs.some((l) => l.message.includes("adding numbers"))).toBe(
      true,
    );
    expect(result.logs.some((l) => l.message.includes("sum computed"))).toBe(
      true,
    );
  });

  it("does not leak host environment variables into execution", async () => {
    process.env.PC_SECRET_CANARY = "do-not-leak";
    try {
      const result = await executePlaybookIsolated({
        invocationId: "inv-env",
        tenantId: "t1",
        sourceCode: `
export async function execute() {
  return { leaked: Boolean(process.env.PC_SECRET_CANARY) };
}
`,
        input: {},
        timeoutMs: 5_000,
      });
      expect(result.ok).toBe(true);
      expect(result.output).toEqual({ leaked: false });
    } finally {
      process.env.PC_SECRET_CANARY = undefined;
    }
  });

  it("captures runtime errors cleanly", async () => {
    const result = await executePlaybookIsolated({
      invocationId: "inv-err",
      tenantId: "t1",
      sourceCode: `
export async function execute() {
  throw new Error("boom!");
}
`,
      input: {},
      timeoutMs: 5_000,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("RUNTIME_ERROR");
    expect(result.error?.message).toContain("boom!");
  });

  it("kills infinite loops when timeoutMs elapses", async () => {
    const result = await executePlaybookIsolated({
      invocationId: "inv-timeout",
      tenantId: "t1",
      sourceCode: `
export async function execute() {
  while (true) {}
}
`,
      input: {},
      timeoutMs: 400,
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("TIMEOUT");
  });
});

describe("pull-based async runner capacity, deadlock prevention, and 7-state machine", () => {
  it("enforces maxConcurrency backpressure and drains remaining tasks as slots free up", async () => {
    let activeNow = 0;
    let maxObserved = 0;
    const completedOrder: string[] = [];

    const runner = new InMemoryPlaybookRunner({
      maxConcurrency: 2,
      async execute(req) {
        activeNow += 1;
        maxObserved = Math.max(maxObserved, activeNow);
        await new Promise((r) => setTimeout(r, 40));
        activeNow -= 1;
        completedOrder.push(req.invocationId);
        return {
          invocationId: req.invocationId,
          ok: true,
          output: { id: req.invocationId },
          logs: [],
          durationMs: 40,
        };
      },
    });

    const results = await Promise.all(
      ["j1", "j2", "j3", "j4", "j5"].map((id) =>
        runner.run({
          invocationId: id,
          tenantId: "t1",
          sourceCode: "",
          input: {},
          timeoutMs: 5_000,
        }),
      ),
    );

    expect(maxObserved).toBe(2);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(completedOrder).toHaveLength(5);
  });

  it("routes nested child calls (callDepth > 0) to interactive pool so saturated primary slots do not deadlock", async () => {
    const runner: InMemoryPlaybookRunner = new InMemoryPlaybookRunner({
      maxConcurrency: 1,
      interactiveMaxConcurrency: 2,
      async execute(req): Promise<PlaybookExecutionResult> {
        if ((req.callDepth ?? 0) === 0) {
          // Primary slot is now 100% saturated (1/1); trigger a nested child call.
          const childResult: PlaybookExecutionResult = await runner.run({
            invocationId: "child-1",
            tenantId: req.tenantId,
            sourceCode: "",
            input: { from: "parent" },
            timeoutMs: 5_000,
            callDepth: 1,
          });
          return {
            invocationId: req.invocationId,
            ok: childResult.ok,
            output: { child: childResult.output },
            logs: [],
            durationMs: 10,
          };
        }
        return {
          invocationId: req.invocationId,
          ok: true,
          output: { nested: true },
          logs: [],
          durationMs: 5,
        };
      },
    });

    const parentResult = await runner.run({
      invocationId: "parent-1",
      tenantId: "t1",
      sourceCode: "",
      input: {},
      timeoutMs: 5_000,
      callDepth: 0,
    });
    expect(parentResult.ok).toBe(true);
    expect(parentResult.output).toEqual({ child: { nested: true } });
  });

  it("handles out-of-order events, cancelling transition, and crashed-runtime fallback cleanly", async () => {
    const playbookRepo = new InMemoryPlaybookRepository();
    const executionRepo = new InMemoryPlaybookExecutionRepository();
    const service = new PlaybookService(
      playbookRepo,
      undefined,
      undefined,
      undefined,
      executionRepo,
    );

    const pb = await service.createPlaybook("t1", "admin", {
      code: "state-machine-test",
      name: "状态机测试",
    });

    // 1. Out-of-order: finished arrives before started (from created/pending)
    await executionRepo.create({
      id: "exec-ooo",
      traceId: "tr-ooo",
      tenantId: "t1",
      playbookId: pb.id,
      versionId: null,
      source: "test_run",
      status: "created",
      input: {},
      createdBy: "admin",
    });
    const okResult: PlaybookExecutionResult = {
      invocationId: "exec-ooo",
      ok: true,
      output: { done: true },
      logs: [],
      executor: { hostname: "rt-1" },
      durationMs: 25,
    };
    await service.handleRuntimeEvent({
      type: "finished",
      invocationId: "exec-ooo",
      tenantId: "t1",
      result: okResult,
      finishedAt: new Date().toISOString(),
    });
    // Late started event MUST NOT revert terminal status back to running
    await service.handleRuntimeEvent({
      type: "started",
      invocationId: "exec-ooo",
      tenantId: "t1",
      executor: { hostname: "rt-1" },
      startedAt: new Date().toISOString(),
    });
    const oooDetail = await executionRepo.findById("t1", "exec-ooo");
    expect(oooDetail?.status).toBe("succeeded");
    expect(oooDetail?.startedAt).not.toBeNull();

    // 2. Crashed runtime fallback while running -> failed (RUNNER_UNAVAILABLE),
    //    preserving the previously recorded executor info and ignoring non-UUID job IDs.
    const crashExecId = "11111111-1111-4111-8111-111111111111";
    await executionRepo.create({
      id: crashExecId,
      traceId: "tr-crash",
      tenantId: "t1",
      playbookId: pb.id,
      versionId: null,
      source: "api",
      status: "created",
      input: {},
      createdBy: "admin",
    });
    await executionRepo.markPending("t1", crashExecId);
    await executionRepo.markRunning({
      id: crashExecId,
      tenantId: "t1",
      executor: { hostname: "rt-dead" },
      startedAt: new Date(),
    });
    await service.handleRuntimeJobFailed(
      "conn-test-not-a-uuid",
      "connector failed",
    );
    await service.handleRuntimeJobFailed(
      crashExecId,
      "job stalled more than allowable limit",
    );
    const crashed = await executionRepo.findById("t1", crashExecId);
    expect(crashed?.status).toBe("failed");
    expect(crashed?.errorCode).toBe("RUNNER_UNAVAILABLE");
    expect(crashed?.executor).toEqual({ hostname: "rt-dead" });
    expect(crashed?.errorMessage).toBe("运行时节点异常中断，任务未能完成");

    // 3. Crashed runtime fallback while cancelling -> cancelled (ABORTED)
    const cancellingCrashId = "22222222-2222-4222-8222-222222222222";
    await executionRepo.create({
      id: cancellingCrashId,
      traceId: "tr-cc",
      tenantId: "t1",
      playbookId: pb.id,
      versionId: null,
      source: "api",
      status: "created",
      input: {},
      createdBy: "admin",
    });
    await executionRepo.markPending("t1", cancellingCrashId);
    await executionRepo.markRunning({
      id: cancellingCrashId,
      tenantId: "t1",
      executor: { hostname: "rt-dead" },
      startedAt: new Date(),
    });
    await executionRepo.markCancelling("t1", cancellingCrashId);
    await service.handleRuntimeJobFailed(cancellingCrashId, "job stalled");
    const cancelledCrash = await executionRepo.findById(
      "t1",
      cancellingCrashId,
    );
    expect(cancelledCrash?.status).toBe("cancelled");
    expect(cancelledCrash?.errorCode).toBe("ABORTED");
    expect(cancelledCrash?.executor).toEqual({ hostname: "rt-dead" });
  });
});
