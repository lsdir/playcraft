import { type PlaybookDetail, SYSTEM_ADMIN_USERNAME } from "@pc/shared";
import { describe, expect, it, vi } from "vitest";
import { InMemoryAgentMessageRepository } from "../agent-message/repository.ts";
import { buildApp } from "../app.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "../auth/bootstrap.ts";
import { InMemoryAuthRepository } from "../auth/in-memory-repository.ts";
import { AuthService } from "../auth/service.ts";
import { SESSION_COOKIE_NAME } from "../auth/session.ts";
import { InMemoryOperationLogRepository } from "../operation-log/in-memory-repository.ts";
import { InMemoryPlaybookRepository } from "./in-memory-repository.ts";
import type { PlaybookRunner } from "./runner.ts";
import { PlaybookService } from "./service.ts";

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) {
    throw new Error("Missing session cookie in response");
  }
  return found.split(";")[0] ?? "";
}

async function createTestServer() {
  const authRepo = new InMemoryAuthRepository();
  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7);
  const opLogRepo = new InMemoryOperationLogRepository();
  const playbookRepo = new InMemoryPlaybookRepository();
  const agentMessageRepo = new InMemoryAgentMessageRepository();
  const runnerRun = vi.fn<PlaybookRunner["run"]>(
    async (req: { invocationId: string }) => ({
      invocationId: req.invocationId,
      ok: true,
      output: { ok: true },
      logs: [],
      durationMs: 5,
    }),
  );
  const runner: PlaybookRunner = {
    capabilities: {
      mode: "queue",
      isolationLevel: "process",
      supportsNetworkPolicy: false,
      supportsHardMemoryLimit: false,
    },
    run: runnerRun,
    healthCheck: async () => ({ ok: true, mode: "queue" }),
  };
  const playbookService = new PlaybookService(
    playbookRepo,
    undefined,
    runner,
    undefined,
    undefined,
    undefined,
    undefined,
    { agentMessageRepository: agentMessageRepo },
  );

  const app = buildApp({
    authService,
    operationLogRepository: opLogRepo,
    playbookService,
    logger: false,
  });

  const loginRes = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: {
      username: SYSTEM_ADMIN_USERNAME,
      password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
    },
  });
  expect(loginRes.statusCode).toBe(200);
  const cookie = extractSessionCookie(loginRes.headers["set-cookie"]);

  // Complete forced password change on bootstrap admin
  const changePwdRes = await app.inject({
    method: "POST",
    url: "/api/auth/change-password",
    headers: { cookie },
    payload: {
      currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
      newPassword: "NewAdminPassword!123",
    },
  });
  expect(changePwdRes.statusCode).toBe(200);

  const defaultTenant = await authRepo.findTenantByCode("default");
  const defaultTenantId = defaultTenant?.id ?? "";

  return {
    app,
    cookie,
    opLogRepo,
    playbookRepo,
    agentMessageRepo,
    runnerRun,
    defaultTenantId,
  };
}

describe("playbook management routes (5-stage gate, immutable versions, agent_messages, tenant isolation)", () => {
  it("rejects unauthenticated requests", async () => {
    const { app } = await createTestServer();
    const res = await app.inject({ method: "GET", url: "/api/playbooks" });
    expect(res.statusCode).toBe(401);
  });

  it("enforces 5-stage gate, cascade reset, 0-case compile pass, immutable publish, rollback, restore, status toggle, and delete", async () => {
    const { app, cookie, runnerRun } = await createTestServer();

    // Invalid code rejected
    const badRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "BAD_CODE!", name: "Bad" },
    });
    expect(badRes.statusCode).toBe(400);

    // Create draft playbook
    const createRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: {
        code: "order-summary",
        name: "订单状态金额汇总",
        description: "按订单状态汇总",
        icon: { type: "emoji", value: "📊", bg: "#E6F4FF" },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<PlaybookDetail>();
    expect(created.status).toBe("draft");
    expect(created.activeVersionId).toBeNull();
    expect(created.hasDraft).toBe(true);
    expect(created.stages.requirements.status).toBe("pending");
    expect(created.stages.design.status).toBe("pending");
    expect(created.stages.develop.status).toBe("pending");
    expect(created.stages.test.status).toBe("pending");
    expect(created.icon).toEqual({
      type: "emoji",
      value: "📊",
      bg: "#E6F4FF",
    });
    expect(created.createdBy).toBe(SYSTEM_ADMIN_USERNAME);

    // Duplicate code returns 409
    const dupRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "order-summary", name: "重复" },
    });
    expect(dupRes.statusCode).toBe(409);

    // Cannot enable unpublished draft
    const enableDraftRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/status`,
      headers: { cookie },
      payload: { status: "published" },
    });
    expect(enableDraftRes.statusCode).toBe(400);

    // Cannot publish while stages are pending -> 409 PLAYBOOK_STAGE_GATE_NOT_MET
    const blockedPubRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/publish`,
      headers: { cookie },
      payload: { changelog: "blocked" },
    });
    expect(blockedPubRes.statusCode).toBe(409);
    expect(blockedPubRes.json().error?.code).toBe(
      "PLAYBOOK_STAGE_GATE_NOT_MET",
    );

    // Update draft with 0 test cases
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${created.id}/draft`,
      headers: { cookie },
      payload: {
        requirements: "## 1. 目标\n统计订单金额",
        develop: {
          code: "export async function execute() { return { ok: true }; }",
        },
        testCases: [],
      },
    });
    expect(patchRes.statusCode).toBe(200);

    // Confirm requirements, design, develop
    for (const stage of ["requirements", "design", "develop"] as const) {
      const confirmRes = await app.inject({
        method: "POST",
        url: `/api/playbooks/${created.id}/stages/${stage}/confirm`,
        headers: { cookie },
      });
      expect(confirmRes.statusCode).toBe(200);
      expect(confirmRes.json<PlaybookDetail>().stages[stage].status).toBe(
        "passed",
      );
    }

    // Rule: 0 test cases skips runner execution; compile/static check pass = test passed
    const testZeroRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/test`,
      headers: { cookie },
      payload: {},
    });
    expect(testZeroRes.statusCode).toBe(200);
    expect(testZeroRes.json().ok).toBe(true);
    expect(runnerRun).not.toHaveBeenCalled();

    // Publish v1 succeeds once all 4 stages pass
    const pub1Res = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/publish`,
      headers: { cookie },
      payload: { changelog: "首版发布" },
    });
    expect(pub1Res.statusCode).toBe(200);
    const v1State = pub1Res.json<PlaybookDetail>();
    expect(v1State.status).toBe("published");
    expect(v1State.activeVersion).toBe(1);
    expect(v1State.hasDraft).toBe(false);
    expect(v1State.versions).toHaveLength(1);
    const v1Id = v1State.versions[0]?.id ?? "";

    // Edit requirements after publish -> resets requirements + ALL downstream stages to pending
    const patch2Res = await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${created.id}/draft`,
      headers: { cookie },
      payload: { requirements: "## 1. 目标\n统计订单金额（v2 草稿）" },
    });
    expect(patch2Res.statusCode).toBe(200);
    const dirtyState = patch2Res.json<PlaybookDetail>();
    expect(dirtyState.hasDraft).toBe(true);
    expect(dirtyState.stages.requirements.status).toBe("pending");
    expect(dirtyState.stages.design.status).toBe("pending");
    expect(dirtyState.stages.develop.status).toBe("pending");
    expect(dirtyState.stages.test.status).toBe("pending");
    expect(dirtyState.versions[0]?.requirements).toBe(
      "## 1. 目标\n统计订单金额",
    );

    // Re-confirm & test, then publish v2
    for (const stage of ["requirements", "design", "develop"] as const) {
      await app.inject({
        method: "POST",
        url: `/api/playbooks/${created.id}/stages/${stage}/confirm`,
        headers: { cookie },
      });
    }
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/test`,
      headers: { cookie },
      payload: {},
    });
    const pub2Res = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/publish`,
      headers: { cookie },
      payload: { changelog: "第二版" },
    });
    expect(pub2Res.statusCode).toBe(200);
    const v2State = pub2Res.json<PlaybookDetail>();
    expect(v2State.activeVersion).toBe(2);
    expect(v2State.versions).toHaveLength(2);

    // Rollback pointer to v1
    const rollbackRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/versions/${v1Id}/rollback`,
      headers: { cookie },
    });
    expect(rollbackRes.statusCode).toBe(200);
    const rolledBack = rollbackRes.json<PlaybookDetail>();
    expect(rolledBack.activeVersion).toBe(1);
    expect(rolledBack.hasDraft).toBe(false);

    // Restore v1 to draft
    const restoreRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/versions/${v1Id}/restore`,
      headers: { cookie },
    });
    expect(restoreRes.statusCode).toBe(200);
    const restored = restoreRes.json<PlaybookDetail>();
    expect(restored.requirements).toBe("## 1. 目标\n统计订单金额");

    // Disable & re-enable
    const disableRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/status`,
      headers: { cookie },
      payload: { status: "disabled" },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(disableRes.json<PlaybookDetail>().status).toBe("disabled");

    const enableRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/status`,
      headers: { cookie },
      payload: { status: "published" },
    });
    expect(enableRes.statusCode).toBe(200);
    expect(enableRes.json<PlaybookDetail>().status).toBe("published");

    // Server-side list filtering
    const listRes = await app.inject({
      method: "GET",
      url: "/api/playbooks?keyword=order&status=published&page=1&pageSize=12",
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().total).toBe(1);

    const emptyListRes = await app.inject({
      method: "GET",
      url: "/api/playbooks?status=draft",
      headers: { cookie },
    });
    expect(emptyListRes.statusCode).toBe(200);
    expect(emptyListRes.json().total).toBe(0);

    // Delete playbook
    const deleteRes = await app.inject({
      method: "DELETE",
      url: `/api/playbooks/${created.id}`,
      headers: { cookie },
    });
    expect(deleteRes.statusCode).toBe(204);

    const afterDeleteRes = await app.inject({
      method: "GET",
      url: `/api/playbooks/${created.id}`,
      headers: { cookie },
    });
    expect(afterDeleteRes.statusCode).toBe(404);

    // Audit logs captured write actions
    const logsRes = await app.inject({
      method: "GET",
      url: "/api/admin/operation-logs?page=1&pageSize=50",
      headers: { cookie },
    });
    expect(logsRes.statusCode).toBe(200);
    const actions = (logsRes.json().items as Array<{ action: string }>).map(
      (l) => l.action,
    );
    expect(actions).toContain("playbook.create");
    expect(actions).toContain("playbook.publish");
    expect(actions).toContain("playbook.delete");
  });

  it("isolates playbooks strictly by tenant", async () => {
    const { app, cookie } = await createTestServer();

    const createdRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "tenant-a-pb", name: "租户 A 剧本" },
    });
    expect(createdRes.statusCode).toBe(201);
    const pbId = createdRes.json<PlaybookDetail>().id;

    const tenantRes = await app.inject({
      method: "POST",
      url: "/api/admin/tenants",
      headers: { cookie },
      payload: { code: "tenant-b", name: "租户 B" },
    });
    expect(tenantRes.statusCode).toBe(201);
    const tenantBId = (tenantRes.json() as { tenant: { id: string } }).tenant
      .id;

    const switchRes = await app.inject({
      method: "POST",
      url: "/api/auth/switch-tenant",
      headers: { cookie },
      payload: { tenantId: tenantBId },
    });
    expect(switchRes.statusCode).toBe(200);

    const listB = await app.inject({
      method: "GET",
      url: "/api/playbooks",
      headers: { cookie },
    });
    expect(listB.statusCode).toBe(200);
    expect(listB.json().total).toBe(0);

    const getB = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}`,
      headers: { cookie },
    });
    expect(getB.statusCode).toBe(404);
  });

  it("manages unified agent_messages with target and scope isolation", async () => {
    const { app, cookie, agentMessageRepo, defaultTenantId } =
      await createTestServer();

    const createdRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "ai-history-pb", name: "AI 历史剧本" },
    });
    expect(createdRes.statusCode).toBe(201);
    const pbId = createdRes.json<PlaybookDetail>().id;

    // Invalid scope rejected
    const badRes = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=invalid`,
      headers: { cookie },
    });
    expect(badRes.statusCode).toBe(400);

    await agentMessageRepo.appendMessage({
      tenantId: defaultTenantId,
      targetType: "playbook",
      targetId: pbId,
      scope: "requirements",
      role: "user",
      content: "帮我优化需求",
      createdBy: "admin",
    });
    await agentMessageRepo.appendMessage({
      tenantId: defaultTenantId,
      targetType: "playbook",
      targetId: pbId,
      scope: "requirements",
      role: "assistant",
      content: "## 1. 目标\n已优化",
      createdBy: "admin",
    });
    await agentMessageRepo.appendMessage({
      tenantId: defaultTenantId,
      targetType: "playbook",
      targetId: pbId,
      scope: "develop",
      role: "user",
      content: "补充空值检查",
      createdBy: "admin",
    });
    // Different target_type sharing the same targetId must remain isolated
    await agentMessageRepo.appendMessage({
      tenantId: defaultTenantId,
      targetType: "connector",
      targetId: pbId,
      scope: "requirements",
      role: "user",
      content: "连接器对话",
      createdBy: "admin",
    });

    const reqListRes = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=requirements`,
      headers: { cookie },
    });
    expect(reqListRes.statusCode).toBe(200);
    expect(reqListRes.json().items).toHaveLength(2);
    expect(reqListRes.json().items[0].role).toBe("user");
    expect(reqListRes.json().items[1].role).toBe("assistant");

    const devListRes = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=develop`,
      headers: { cookie },
    });
    expect(devListRes.statusCode).toBe(200);
    expect(devListRes.json().items).toHaveLength(1);

    // Clearing requirements scope leaves develop scope and connector target intact
    const clearRes = await app.inject({
      method: "DELETE",
      url: `/api/playbooks/${pbId}/ai/messages?scope=requirements`,
      headers: { cookie },
    });
    expect(clearRes.statusCode).toBe(204);

    const reqAfterClear = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=requirements`,
      headers: { cookie },
    });
    expect(reqAfterClear.json().items).toHaveLength(0);

    const devAfterClear = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=develop`,
      headers: { cookie },
    });
    expect(devAfterClear.json().items).toHaveLength(1);

    const connectorMessages = await agentMessageRepo.listMessages(
      defaultTenantId,
      "connector",
      pbId,
      "requirements",
    );
    expect(connectorMessages).toHaveLength(1);
  });

  it("supports single-case execution (caseId), keeps partial runs pending, and promotes test gate to passed once all cases pass", async () => {
    const { app, cookie, runnerRun } = await createTestServer();
    runnerRun.mockImplementation(
      async (req: {
        invocationId: string;
        input?: Record<string, unknown>;
      }) => ({
        invocationId: req.invocationId,
        ok: true,
        output: { doubled: Number(req.input?.n ?? 0) * 2 },
        logs: [
          {
            timestamp: "2027-01-01T00:00:00.000Z",
            level: "info" as const,
            message: `computed n=${String(req.input?.n)}`,
          },
        ],
        durationMs: 12,
      }),
    );

    const createRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "single-case-test", name: "单条用例测试" },
    });
    expect(createRes.statusCode).toBe(201);
    const pbId = (createRes.json() as PlaybookDetail).id;

    const inputSchema = {
      type: "object",
      properties: { n: { type: "number" } },
      required: ["n"],
    };
    const outputSchema = {
      type: "object",
      properties: { doubled: { type: "number" } },
      required: ["doubled"],
    };
    const code =
      "export async function execute(input: { n: number }) { return { doubled: input.n * 2 }; }";

    await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/stages/requirements/confirm`,
      headers: { cookie },
      payload: { requirements: "将输入数字翻倍" },
    });
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/stages/design/confirm`,
      headers: { cookie },
      payload: { design: { inputSchema, outputSchema } },
    });
    await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/stages/develop/confirm`,
      headers: { cookie },
      payload: { develop: { code } },
    });

    const initialCases = [
      {
        id: "tc-1",
        name: "正数翻倍",
        input: { n: 3 },
        expectedOutput: { doubled: 6 },
      },
      {
        id: "tc-2",
        name: "零值翻倍",
        input: { n: 0 },
        expectedOutput: { doubled: 99 }, // intentionally wrong expectation
      },
    ];

    // 1. Running only tc-1 executes runner once; tc-1 passes, tc-2 is unrun -> stages.test stays pending
    runnerRun.mockClear();
    const partialRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/test`,
      headers: { cookie },
      payload: {
        code,
        inputSchema,
        outputSchema,
        testCases: initialCases,
        caseId: "tc-1",
      },
    });
    expect(partialRes.statusCode).toBe(200);
    expect(runnerRun).toHaveBeenCalledTimes(1);
    const partialReport = partialRes.json();
    expect(partialReport.ok).toBe(false);
    expect(partialReport.testResults).toHaveLength(1);
    expect(partialReport.testResults[0].id).toBe("tc-1");
    expect(partialReport.testResults[0].passed).toBe(true);
    expect(partialReport.testResults[0].logs).toHaveLength(2);

    const detailAfterPartial = (
      await app.inject({
        method: "GET",
        url: `/api/playbooks/${pbId}`,
        headers: { cookie },
      })
    ).json() as PlaybookDetail;
    expect(detailAfterPartial.stages.develop.status).toBe("passed");
    expect(detailAfterPartial.stages.test.status).toBe("pending");

    // 2. Running full suite fails on tc-2 -> stages.test becomes failed
    const fullFailRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/test`,
      headers: { cookie },
      payload: { code, inputSchema, outputSchema, testCases: initialCases },
    });
    expect(fullFailRes.statusCode).toBe(200);
    expect(fullFailRes.json().ok).toBe(false);

    // 3. Fix tc-2 expectation inline and run ONLY tc-2 -> merges preserved tc-1 pass + new tc-2 pass -> stages.test becomes passed!
    const fixedCases = [
      initialCases[0],
      { ...initialCases[1], expectedOutput: { doubled: 0 } },
    ];
    runnerRun.mockClear();
    const singleFixRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${pbId}/test`,
      headers: { cookie },
      payload: {
        code,
        inputSchema,
        outputSchema,
        testCases: fixedCases,
        caseId: "tc-2",
      },
    });
    expect(singleFixRes.statusCode).toBe(200);
    expect(runnerRun).toHaveBeenCalledTimes(1);
    expect(singleFixRes.json().ok).toBe(true);
    expect(singleFixRes.json().testResults).toHaveLength(2);

    const detailAfterFix = (
      await app.inject({
        method: "GET",
        url: `/api/playbooks/${pbId}`,
        headers: { cookie },
      })
    ).json() as PlaybookDetail;
    expect(detailAfterFix.stages.requirements.status).toBe("passed");
    expect(detailAfterFix.stages.design.status).toBe("passed");
    expect(detailAfterFix.stages.develop.status).toBe("passed");
    expect(detailAfterFix.stages.test.status).toBe("passed");
  });
});
