import {
  type AuthUser,
  PORTAL_AGENT_SCOPE,
  PORTAL_AGENT_TARGET_TYPE,
  SYSTEM_ADMIN_USERNAME,
} from "@pc/shared";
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
import type { ModelService } from "../model/service.ts";
import type { PlaybookExecutionRepository } from "../playbook/execution-repository.ts";
import type { PlaybookService } from "../playbook/service.ts";
import { PortalAgentService } from "../portal-agent/service.ts";

function extractSessionCookie(header: string | string[] | undefined): string {
  const list = Array.isArray(header) ? header : header ? [header] : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error("Missing session cookie");
  return found.split(";")[0] ?? "";
}

describe("PortalAgentService & routes", () => {
  it("exposes run_playbook only when playbook:read is granted and returns real execution output", async () => {
    const agentMessageRepository = new InMemoryAgentMessageRepository();
    const submitPublishedPlaybookByCode = vi.fn(async () => ({
      executionId: "exec-1",
      traceId: "trace-1",
      status: "pending" as const,
    }));
    const service = new PortalAgentService({
      agentMessageRepository,
      modelService: {} as ModelService,
      playbookService: {
        listPlaybooks: vi.fn(async () => ({
          total: 1,
          items: [
            {
              id: "pb-1",
              code: "cli-word-counter",
              name: "CLI 词频统计",
              status: "published",
              description: "统计词频",
            },
          ],
        })),
        submitPublishedPlaybookByCode,
      } as unknown as PlaybookService,
      playbookExecutionRepository: {
        findById: vi.fn(async () => ({
          id: "exec-1",
          status: "succeeded",
          output: { totalWords: 3, top: "hello" },
          errorCode: null,
          errorMessage: "",
          durationMs: 120,
        })),
      } as unknown as PlaybookExecutionRepository,
    });

    const limitedUser: AuthUser = {
      id: "u-limited",
      username: "limited",
      nickName: "Limited",
      email: "",
      avatar: "",
      status: "active",
      resetPassword: false,
      tenantId: "t-1",
      currentTenant: null,
      tenants: [],
      roles: [],
      permissions: ["connector:read"],
    };
    const limitedTools = service.buildTools("t-1", limitedUser, {
      emitStatus: vi.fn(),
      emitCard: vi.fn(),
    });
    expect(limitedTools.run_playbook).toBeUndefined();
    expect(limitedTools.list_playbooks).toBeUndefined();
    expect(limitedTools.get_playbook_draft).toBeUndefined();
    expect(limitedTools.create_playbook).toBeUndefined();
    expect(limitedTools.update_playbook_draft).toBeUndefined();
    expect(limitedTools.confirm_playbook_stage).toBeUndefined();
    expect(limitedTools.test_playbook_draft).toBeUndefined();
    expect(limitedTools.publish_playbook).toBeUndefined();
    expect(limitedTools.create_connector).toBeUndefined();

    const fullUser: AuthUser = {
      ...limitedUser,
      id: "u-full",
      permissions: ["playbook:read", "playbook:write", "connector:write"],
    };
    const emittedCards: unknown[] = [];
    const emittedStatuses: string[] = [];
    const fullTools = service.buildTools("t-1", fullUser, {
      emitStatus: (s) => emittedStatuses.push(s),
      emitCard: (c) => emittedCards.push(c),
    });
    expect(fullTools.run_playbook).toBeDefined();
    expect(fullTools.get_playbook_draft).toBeDefined();
    expect(fullTools.create_playbook).toBeDefined();
    expect(fullTools.update_playbook_draft).toBeDefined();
    expect(fullTools.confirm_playbook_stage).toBeDefined();
    expect(fullTools.test_playbook_draft).toBeDefined();
    expect(fullTools.publish_playbook).toBeDefined();
    const runTool = fullTools.run_playbook as {
      execute: (
        args: { playbookCode: string; input: Record<string, unknown> },
        opts: { toolCallId: string; messages: never[]; context: unknown },
      ) => Promise<unknown>;
    };

    const result = await runTool.execute(
      {
        playbookCode: "cli-word-counter",
        input: { text: "hello hello world" },
      },
      { toolCallId: "tc-1", messages: [], context: {} },
    );
    expect(submitPublishedPlaybookByCode).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      ok: true,
      playbookCode: "cli-word-counter",
      status: "succeeded",
      output: { totalWords: 3, top: "hello" },
      durationMs: 120,
    });
    expect(emittedCards).toHaveLength(1);
    expect(emittedCards[0]).toMatchObject({
      kind: "playbook_run",
      status: "succeeded",
      executionId: "exec-1",
    });
    expect(emittedStatuses.length).toBeGreaterThanOrEqual(2);
  });

  it("lists and clears persisted portal agent messages", async () => {
    const authRepo = new InMemoryAuthRepository();
    await bootstrapAuthData(authRepo);
    const authService = new AuthService(authRepo, 7);
    const agentMessageRepository = new InMemoryAgentMessageRepository();
    const portalAgentService = new PortalAgentService({
      agentMessageRepository,
      modelService: {} as ModelService,
    });
    const app = buildApp({ authService, portalAgentService, logger: false });

    const loginRes = await app.inject({
      method: "POST",
      url: "/api/auth/login",
      payload: {
        username: SYSTEM_ADMIN_USERNAME,
        password: SYSTEM_ADMIN_DEFAULT_PASSWORD,
      },
    });
    const cookie = extractSessionCookie(loginRes.headers["set-cookie"]);
    await app.inject({
      method: "POST",
      url: "/api/auth/change-password",
      headers: { cookie },
      payload: {
        currentPassword: SYSTEM_ADMIN_DEFAULT_PASSWORD,
        newPassword: "NewAdminPassword!123",
      },
    });
    const meRes = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: { cookie },
    });
    const user = meRes.json().user as { id: string; tenantId: string };

    await agentMessageRepository.appendMessage({
      tenantId: user.tenantId,
      targetType: PORTAL_AGENT_TARGET_TYPE,
      targetId: user.id,
      scope: "session-a",
      role: "user",
      content: "Session A question",
      metadata: null,
      createdBy: "admin",
    });
    await agentMessageRepository.appendMessage({
      tenantId: user.tenantId,
      targetType: PORTAL_AGENT_TARGET_TYPE,
      targetId: user.id,
      scope: "session-b",
      role: "user",
      content: "Session B question",
      metadata: null,
      createdBy: "admin",
    });

    const sessionsRes = await app.inject({
      method: "GET",
      url: "/api/portal-agent/sessions",
      headers: { cookie },
    });
    expect(sessionsRes.statusCode).toBe(200);
    expect(sessionsRes.json().items).toHaveLength(2);

    const listARes = await app.inject({
      method: "GET",
      url: "/api/portal-agent/messages?sessionId=session-a",
      headers: { cookie },
    });
    expect(listARes.statusCode).toBe(200);
    expect(listARes.json().items).toHaveLength(1);
    expect(listARes.json().items[0].content).toBe("Session A question");

    const clearARes = await app.inject({
      method: "DELETE",
      url: "/api/portal-agent/messages?sessionId=session-a",
      headers: { cookie },
    });
    expect(clearARes.statusCode).toBe(200);

    const afterARes = await app.inject({
      method: "GET",
      url: "/api/portal-agent/messages?sessionId=session-a",
      headers: { cookie },
    });
    expect(afterARes.json().items).toHaveLength(0);

    const afterBRes = await app.inject({
      method: "GET",
      url: "/api/portal-agent/messages?sessionId=session-b",
      headers: { cookie },
    });
    expect(afterBRes.json().items).toHaveLength(1);
    await app.close();
  });
});
