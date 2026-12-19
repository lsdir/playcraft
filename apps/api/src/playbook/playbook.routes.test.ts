import { type PlaybookDetail, SYSTEM_ADMIN_USERNAME } from "@pc/shared";
import { describe, expect, it } from "vitest";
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
  const playbookService = new PlaybookService(playbookRepo);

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

  return { app, cookie, opLogRepo, playbookRepo, defaultTenantId };
}

describe("playbook management routes (CRUD, immutable versions, tenant isolation)", () => {
  it("rejects unauthenticated requests", async () => {
    const { app } = await createTestServer();
    const res = await app.inject({ method: "GET", url: "/api/playbooks" });
    expect(res.statusCode).toBe(401);
  });

  it("supports create, draft update, immutable publish, rollback, restore, status toggle, and delete", async () => {
    const { app, cookie } = await createTestServer();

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
        iconUrl: "emoji:📊|#E6F4FF",
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json<PlaybookDetail>();
    expect(created.status).toBe("draft");
    expect(created.publishedVersionId).toBeNull();
    expect(created.hasUnpublishedChanges).toBe(true);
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

    // Update draft
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${created.id}/draft`,
      headers: { cookie },
      payload: {
        sop: "## 1. 目标\n统计订单金额",
        draftCode: "export async function execute() { return { ok: true }; }",
        testCases: [
          {
            id: "tc-1",
            name: "空数组",
            input: { orders: [] },
            expectedOutput: { ok: true },
          },
        ],
      },
    });
    expect(patchRes.statusCode).toBe(200);
    const patched = patchRes.json<PlaybookDetail>();
    expect(patched.testCases).toHaveLength(1);

    // Publish v1
    const pub1Res = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/publish`,
      headers: { cookie },
      payload: { changelog: "首版发布" },
    });
    expect(pub1Res.statusCode).toBe(200);
    const v1State = pub1Res.json<PlaybookDetail>();
    expect(v1State.status).toBe("published");
    expect(v1State.publishedVersionNumber).toBe(1);
    expect(v1State.hasUnpublishedChanges).toBe(false);
    expect(v1State.versions).toHaveLength(1);
    expect(v1State.versions[0]?.isActive).toBe(true);
    const v1Id = v1State.versions[0]?.id ?? "";

    // Edit draft after publish -> dirty without mutating v1
    const patch2Res = await app.inject({
      method: "PATCH",
      url: `/api/playbooks/${created.id}/draft`,
      headers: { cookie },
      payload: { sop: "## 1. 目标\n统计订单金额（v2 草稿）" },
    });
    expect(patch2Res.statusCode).toBe(200);
    const dirtyState = patch2Res.json<PlaybookDetail>();
    expect(dirtyState.hasUnpublishedChanges).toBe(true);
    expect(dirtyState.versions[0]?.sop).toBe("## 1. 目标\n统计订单金额");

    // Publish v2
    const pub2Res = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/publish`,
      headers: { cookie },
      payload: { changelog: "第二版" },
    });
    expect(pub2Res.statusCode).toBe(200);
    const v2State = pub2Res.json<PlaybookDetail>();
    expect(v2State.publishedVersionNumber).toBe(2);
    expect(v2State.versions).toHaveLength(2);
    expect(v2State.versions.find((v) => v.versionNumber === 2)?.isActive).toBe(
      true,
    );
    expect(v2State.versions.find((v) => v.versionNumber === 1)?.isActive).toBe(
      false,
    );

    // Rollback pointer to v1 -> v1 becomes active, v2 becomes inactive
    const rollbackRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/versions/${v1Id}/rollback`,
      headers: { cookie },
    });
    expect(rollbackRes.statusCode).toBe(200);
    const rolledBack = rollbackRes.json<PlaybookDetail>();
    expect(rolledBack.publishedVersionNumber).toBe(1);
    expect(
      rolledBack.versions.find((v) => v.versionNumber === 1)?.isActive,
    ).toBe(true);
    expect(
      rolledBack.versions.find((v) => v.versionNumber === 2)?.isActive,
    ).toBe(false);
    expect(rolledBack.hasUnpublishedChanges).toBe(false);

    // Restore v1 to draft -> matches live, no longer dirty
    const restoreRes = await app.inject({
      method: "POST",
      url: `/api/playbooks/${created.id}/versions/${v1Id}/restore`,
      headers: { cookie },
    });
    expect(restoreRes.statusCode).toBe(200);
    const restored = restoreRes.json<PlaybookDetail>();
    expect(restored.sop).toBe("## 1. 目标\n统计订单金额");
    expect(restored.hasUnpublishedChanges).toBe(false);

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

    // Create playbook in default tenant
    const createdRes = await app.inject({
      method: "POST",
      url: "/api/playbooks",
      headers: { cookie },
      payload: { code: "tenant-a-pb", name: "租户 A 剧本" },
    });
    expect(createdRes.statusCode).toBe(201);
    const pbId = createdRes.json<PlaybookDetail>().id;

    // Create second tenant and switch session into it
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

    // Tenant B cannot see or fetch Tenant A's playbook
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

  it("manages scoped AI conversation messages and rejects invalid scope", async () => {
    const { app, cookie, playbookRepo, defaultTenantId } =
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

    await playbookRepo.appendAiMessage({
      tenantId: defaultTenantId,
      playbookId: pbId,
      scope: "sop",
      role: "user",
      content: "帮我优化 SOP",
      createdBy: "admin",
    });
    await playbookRepo.appendAiMessage({
      tenantId: defaultTenantId,
      playbookId: pbId,
      scope: "sop",
      role: "assistant",
      content: "## 1. 目标\n已优化",
      createdBy: "admin",
    });
    await playbookRepo.appendAiMessage({
      tenantId: defaultTenantId,
      playbookId: pbId,
      scope: "code",
      role: "user",
      content: "补充空值检查",
      createdBy: "admin",
    });

    const sopListRes = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=sop`,
      headers: { cookie },
    });
    expect(sopListRes.statusCode).toBe(200);
    expect(sopListRes.json().items).toHaveLength(2);
    expect(sopListRes.json().items[0].role).toBe("user");
    expect(sopListRes.json().items[1].role).toBe("assistant");

    const codeListRes = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=code`,
      headers: { cookie },
    });
    expect(codeListRes.statusCode).toBe(200);
    expect(codeListRes.json().items).toHaveLength(1);

    // Clearing sop scope leaves code scope intact
    const clearSopRes = await app.inject({
      method: "DELETE",
      url: `/api/playbooks/${pbId}/ai/messages?scope=sop`,
      headers: { cookie },
    });
    expect(clearSopRes.statusCode).toBe(204);

    const sopAfterClear = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=sop`,
      headers: { cookie },
    });
    expect(sopAfterClear.json().items).toHaveLength(0);

    const codeAfterSopClear = await app.inject({
      method: "GET",
      url: `/api/playbooks/${pbId}/ai/messages?scope=code`,
      headers: { cookie },
    });
    expect(codeAfterSopClear.json().items).toHaveLength(1);
  });
});
