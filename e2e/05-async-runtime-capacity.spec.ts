import { expect, test } from "@playwright/test";
import { loginAsAdmin } from "./helpers/auth.ts";
import {
  E2E_RUNTIME_MAX_CONCURRENCY,
  E2E_RUNTIME_URL,
} from "./helpers/constants.ts";

interface ExecutionDetailBody {
  id: string;
  status: string;
  errorCode: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  output: Record<string, unknown> | null;
}

interface RuntimeHealthBody {
  ok: boolean;
  mode: string;
  capacity?: {
    onlineNodes: number;
    totalSlots: number;
    activeSlots: number;
    availableSlots: number;
    queuedJobs: number;
  };
}

function isTerminal(status: string): boolean {
  return (
    status === "succeeded" || status === "failed" || status === "cancelled"
  );
}

function computeMaxOverlap(
  intervals: Array<{ start: number; end: number }>,
): number {
  const events: Array<{ t: number; delta: number }> = [];
  for (const { start, end } of intervals) {
    events.push({ t: start, delta: 1 });
    events.push({ t: end, delta: -1 });
  }
  events.sort((a, b) => a.t - b.t || a.delta - b.delta);
  let active = 0;
  let maxActive = 0;
  for (const ev of events) {
    active += ev.delta;
    maxActive = Math.max(maxActive, active);
  }
  return maxActive;
}

test.describe("async runtime decoupling, capacity backpressure, and cancellation", () => {
  test("removes HTTP push endpoints, enforces maxConcurrency=2 backpressure, cancels pending/running tasks via UI, and avoids parent-child deadlock", async ({
    page,
  }) => {
    await loginAsAdmin(page);

    // 1. Runtime HTTP push endpoints are completely gone; control plane reports live queue capacity.
    const pushInvoke = await page.request.post(`${E2E_RUNTIME_URL}/invoke`, {
      data: {},
    });
    expect(pushInvoke.status()).toBe(404);
    const pushConn = await page.request.post(
      `${E2E_RUNTIME_URL}/connector-test`,
      { data: {} },
    );
    expect(pushConn.status()).toBe(404);

    // Wait briefly in case runtime heartbeat just refreshed after reset-db flush.
    let health: RuntimeHealthBody | null = null;
    for (let i = 0; i < 20; i++) {
      const res = await page.request.get("/api/playbooks/runtime/health");
      expect(res.ok()).toBe(true);
      const body = (await res.json()) as RuntimeHealthBody;
      if (body.ok && (body.capacity?.onlineNodes ?? 0) >= 1) {
        health = body;
        break;
      }
      await page.waitForTimeout(400);
    }
    expect(health?.ok).toBe(true);
    expect(health?.mode).toBe("queue");
    expect(health?.capacity?.totalSlots).toBe(E2E_RUNTIME_MAX_CONCURRENCY);

    // 2. Create & publish a slow playbook (700ms) and fire 5 concurrent async invokes.
    const slowCreate = await page.request.post("/api/playbooks", {
      data: { code: "e2e-async-slow", name: "E2E 异步背压测试" },
    });
    expect(slowCreate.status()).toBe(201);
    const slowPb = (await slowCreate.json()) as { id: string };

    const slowCode = `
export async function execute(input: { idx: number }) {
  const startedAtMs = Date.now();
  await new Promise((r) => setTimeout(r, 700));
  const endedAtMs = Date.now();
  return { idx: input.idx, startedAtMs, endedAtMs };
}
`.trim();
    expect(
      (
        await page.request.patch(`/api/playbooks/${slowPb.id}/draft`, {
          data: {
            develop: { code: slowCode },
            design: {
              inputSchema: {
                type: "object",
                properties: { idx: { type: "number" } },
                required: ["idx"],
              },
              outputSchema: {
                type: "object",
                properties: {
                  idx: { type: "number" },
                  startedAtMs: { type: "number" },
                  endedAtMs: { type: "number" },
                },
              },
            },
          },
        })
      ).ok(),
    ).toBe(true);
    for (const stage of ["requirements", "design", "develop"] as const) {
      expect(
        (
          await page.request.post(
            `/api/playbooks/${slowPb.id}/stages/${stage}/confirm`,
          )
        ).ok(),
      ).toBe(true);
    }
    expect(
      (
        await page.request.post(`/api/playbooks/${slowPb.id}/test`, {
          data: {},
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await page.request.post(`/api/playbooks/${slowPb.id}/publish`, {
          data: { changelog: "v1" },
        })
      ).ok(),
    ).toBe(true);

    const submitResponses = await Promise.all(
      [1, 2, 3, 4, 5].map((idx) =>
        page.request.post(`/api/playbooks/${slowPb.id}/invoke`, {
          data: { input: { idx }, timeoutMs: 15_000 },
        }),
      ),
    );
    const acceptedList = await Promise.all(
      submitResponses.map(async (res) => {
        expect(res.status()).toBe(202);
        return (await res.json()) as {
          executionId: string;
          status: string;
        };
      }),
    );
    expect(acceptedList.every((a) => a.status === "pending")).toBe(true);

    // Sample live runtime health while saturated: activeSlots must never exceed maxConcurrency.
    let sawSaturation = false;
    for (let i = 0; i < 15; i++) {
      const hRes = await page.request.get("/api/playbooks/runtime/health");
      const hBody = (await hRes.json()) as RuntimeHealthBody;
      const active = hBody.capacity?.activeSlots ?? 0;
      expect(active).toBeLessThanOrEqual(E2E_RUNTIME_MAX_CONCURRENCY);
      if (active === E2E_RUNTIME_MAX_CONCURRENCY) {
        sawSaturation = true;
        break;
      }
      await page.waitForTimeout(100);
    }
    expect(sawSaturation).toBe(true);

    // Wait for all 5 executions to complete and verify actual child process overlap <= 2.
    const completedDetails: ExecutionDetailBody[] = [];
    for (const { executionId } of acceptedList) {
      let detail: ExecutionDetailBody | null = null;
      for (let i = 0; i < 60; i++) {
        const dRes = await page.request.get(
          `/api/playbooks/${slowPb.id}/executions/${executionId}`,
        );
        expect(dRes.ok()).toBe(true);
        const body = (await dRes.json()) as ExecutionDetailBody;
        if (isTerminal(body.status)) {
          detail = body;
          break;
        }
        await page.waitForTimeout(150);
      }
      expect(detail?.status).toBe("succeeded");
      expect(detail?.startedAt).toBeTruthy();
      expect(detail?.finishedAt).toBeTruthy();
      if (detail) completedDetails.push(detail);
    }

    const intervals = completedDetails.map((d) => ({
      start: Number(d.output?.startedAtMs),
      end: Number(d.output?.endedAtMs),
    }));
    expect(computeMaxOverlap(intervals)).toBeLessThanOrEqual(
      E2E_RUNTIME_MAX_CONCURRENCY,
    );

    // 3. Cancellation E2E: pending cancel via API + running cancel via real UI button.
    const cancelCreate = await page.request.post("/api/playbooks", {
      data: { code: "e2e-async-cancel", name: "E2E 长程取消测试" },
    });
    expect(cancelCreate.status()).toBe(201);
    const cancelPb = (await cancelCreate.json()) as { id: string };
    expect(
      (
        await page.request.patch(`/api/playbooks/${cancelPb.id}/draft`, {
          data: {
            develop: {
              code: `
export async function execute() {
  await new Promise((r) => setTimeout(r, 20_000));
  return { done: true };
}
`.trim(),
            },
          },
        })
      ).ok(),
    ).toBe(true);
    for (const stage of ["requirements", "design", "develop"] as const) {
      expect(
        (
          await page.request.post(
            `/api/playbooks/${cancelPb.id}/stages/${stage}/confirm`,
          )
        ).ok(),
      ).toBe(true);
    }
    expect(
      (
        await page.request.post(`/api/playbooks/${cancelPb.id}/test`, {
          data: {},
        })
      ).ok(),
    ).toBe(true);
    expect(
      (
        await page.request.post(`/api/playbooks/${cancelPb.id}/publish`, {
          data: { changelog: "v1" },
        })
      ).ok(),
    ).toBe(true);

    // Submit 3 jobs -> 2 running, 1 pending
    const cancelSubmissions = await Promise.all(
      [1, 2, 3].map(async () => {
        const res = await page.request.post(
          `/api/playbooks/${cancelPb.id}/invoke`,
          { data: { input: {}, timeoutMs: 25_000 } },
        );
        expect(res.status()).toBe(202);
        return (await res.json()) as { executionId: string };
      }),
    );

    // Wait until 2 are running and 1 is pending
    let pendingId = "";
    const runningIds: string[] = [];
    for (let i = 0; i < 40; i++) {
      runningIds.length = 0;
      pendingId = "";
      for (const s of cancelSubmissions) {
        const dRes = await page.request.get(
          `/api/playbooks/${cancelPb.id}/executions/${s.executionId}`,
        );
        const body = (await dRes.json()) as ExecutionDetailBody;
        if (body.status === "running") runningIds.push(body.id);
        if (body.status === "pending") pendingId = body.id;
      }
      if (runningIds.length === 2 && pendingId) break;
      await page.waitForTimeout(100);
    }
    expect(runningIds).toHaveLength(2);
    expect(pendingId).toBeTruthy();

    // Cancel the pending job immediately -> becomes cancelled without running
    const pendingCancelRes = await page.request.post(
      `/api/playbooks/${cancelPb.id}/executions/${pendingId}/cancel`,
    );
    expect(pendingCancelRes.ok()).toBe(true);
    const pendingAfter = (await pendingCancelRes.json()) as ExecutionDetailBody;
    expect(pendingAfter.status).toBe("cancelled");
    expect(pendingAfter.errorCode).toBe("ABORTED");

    // Cancel one running job directly through the Web Console UI (/workspace/executions)
    // via the list-taste "更多" dropdown + Modal.confirm confirmation dialog.
    await page.goto(`/workspace/executions?playbookId=${cancelPb.id}`);
    const runningRow = page
      .locator("tr", { hasText: "E2E 长程取消测试" })
      .filter({ hasText: "执行中" })
      .first();
    await expect(runningRow).toBeVisible();
    await runningRow.getByRole("button", { name: "更多" }).click();
    await page.getByRole("menuitem", { name: "取消" }).click();
    const confirmModal = page.locator(".ant-modal-confirm");
    await expect(confirmModal).toBeVisible();
    await confirmModal.locator("button.ant-btn-primary").click();

    // Cancel the remaining running job via API so all slots drain cleanly
    for (const rId of runningIds) {
      await page.request.post(`/api/playbook-executions/${rId}/cancel`);
    }

    for (const rId of runningIds) {
      let settled: ExecutionDetailBody | null = null;
      for (let i = 0; i < 50; i++) {
        const dRes = await page.request.get(
          `/api/playbooks/${cancelPb.id}/executions/${rId}`,
        );
        const body = (await dRes.json()) as ExecutionDetailBody;
        if (isTerminal(body.status)) {
          settled = body;
          break;
        }
        await page.waitForTimeout(100);
      }
      expect(settled?.status).toBe("cancelled");
      expect(settled?.errorCode).toBe("ABORTED");
    }

    // Open execution detail drawer in UI to confirm startedAt field and cancelled alert render cleanly.
    await page.reload();
    const firstRow = page
      .locator("tr", { hasText: "E2E 长程取消测试" })
      .first();
    await expect(firstRow).toBeVisible();
    await firstRow.getByRole("button", { name: "查看" }).click();
    const drawer = page.locator(".ant-drawer-open");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText("开始执行时间")).toBeVisible();
    await expect(drawer.getByText("已取消").first()).toBeVisible();

    // 4. Anti-deadlock verification: saturate 2/2 primary slots with 2 concurrent parent playbooks
    // that each invoke a child playbook + connector + LLM via interactive pool.
    const orchListRes = await page.request.get(
      "/api/playbooks?keyword=e2e-orchestrator&page=1&pageSize=10",
    );
    const orchList = (await orchListRes.json()) as {
      items: Array<{ id: string; code: string }>;
    };
    const orchestrator = orchList.items.find(
      (p) => p.code === "e2e-orchestrator",
    );
    expect(orchestrator).toBeTruthy();

    const concurrentParents = await Promise.all(
      ["node-a", "node-b"].map(async (target) => {
        const res = await page.request.post(
          `/api/playbooks/${orchestrator?.id}/invoke`,
          {
            data: {
              input: { target, ticket: "urgent billing check" },
              timeoutMs: 20_000,
            },
          },
        );
        expect(res.status()).toBe(202);
        return (await res.json()) as { executionId: string };
      }),
    );

    for (const p of concurrentParents) {
      let detail: ExecutionDetailBody | null = null;
      for (let i = 0; i < 60; i++) {
        const dRes = await page.request.get(
          `/api/playbooks/${orchestrator?.id}/executions/${p.executionId}`,
        );
        const body = (await dRes.json()) as ExecutionDetailBody;
        if (isTerminal(body.status)) {
          detail = body;
          break;
        }
        await page.waitForTimeout(150);
      }
      expect(detail?.status).toBe("succeeded");
    }
  });
});
