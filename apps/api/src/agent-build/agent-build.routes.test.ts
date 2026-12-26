import {
  type AgentBuildJobDetail,
  type PaginatedResult,
  type PlaybookItem,
  SYSTEM_ADMIN_USERNAME,
} from "@pc/shared";
import { describe, expect, it } from "vitest";
import { buildApp } from "../app.ts";
import {
  SYSTEM_ADMIN_DEFAULT_PASSWORD,
  bootstrapAuthData,
} from "../auth/bootstrap.ts";
import { InMemoryAuthRepository } from "../auth/in-memory-repository.ts";
import { AuthService } from "../auth/service.ts";
import { SESSION_COOKIE_NAME } from "../auth/session.ts";
import { InMemoryConnectorRepository } from "../connector/in-memory-repository.ts";
import { ConnectorService } from "../connector/service.ts";
import { InMemoryModelProviderRepository } from "../model/in-memory-repository.ts";
import { ModelService } from "../model/service.ts";
import type { PlaybookAiAssistant } from "../playbook/ai-assistant.ts";
import { InMemoryPlaybookRepository } from "../playbook/in-memory-repository.ts";
import { PlaybookService } from "../playbook/service.ts";
import { InMemoryAgentBuildJobRepository } from "./in-memory-repository.ts";
import { AgentBuildService } from "./service.ts";

function extractSessionCookie(
  setCookieHeader: string | string[] | undefined,
): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const found = list.find((item) => item.startsWith(`${SESSION_COOKIE_NAME}=`));
  if (!found) throw new Error("Missing session cookie in response");
  return found.split(";")[0] ?? "";
}

async function createTestServer() {
  const authRepo = new InMemoryAuthRepository();
  await bootstrapAuthData(authRepo);
  const authService = new AuthService(authRepo, 7);
  const modelRepo = new InMemoryModelProviderRepository();
  const modelService = new ModelService(
    modelRepo,
    "test-secret-key-32-bytes-ok",
  );
  const connectorRepo = new InMemoryConnectorRepository();
  const connectorService = new ConnectorService(connectorRepo);
  const playbookRepo = new InMemoryPlaybookRepository();
  const playbookService = new PlaybookService(
    playbookRepo,
    undefined,
    undefined,
    connectorService,
  );
  const jobRepo = new InMemoryAgentBuildJobRepository();
  const fakeAi = {} as PlaybookAiAssistant;
  const agentBuildService = new AgentBuildService({
    repo: jobRepo,
    modelService,
    playbookService,
    playbookAi: fakeAi,
    connectorService,
  });

  const app = buildApp({
    authService,
    modelService,
    playbookService,
    connectorService,
    agentBuildService,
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

  return { app, cookie, jobRepo };
}

describe("agent-build routes", () => {
  it("rejects unauthenticated requests", async () => {
    const { app } = await createTestServer();

    const r1 = await app.inject({
      method: "POST",
      url: "/api/playbooks/agent-build/clarify",
      payload: { name: "x", code: "test-pb", round: 0 },
    });
    expect(r1.statusCode).toBe(401);

    const r2 = await app.inject({
      method: "GET",
      url: "/api/agent-build-jobs/00000000-0000-0000-0000-000000000001",
    });
    expect(r2.statusCode).toBe(401);
  });

  it("caps clarification at 3 rounds and returns ready=true without calling a model", async () => {
    const { app, cookie } = await createTestServer();

    const res = await app.inject({
      method: "POST",
      url: "/api/playbooks/agent-build/clarify",
      headers: { cookie },
      payload: {
        name: "测试剧本",
        code: "test-clarify-cap",
        round: 3,
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ready: true, questions: [] });

    const connRes = await app.inject({
      method: "POST",
      url: "/api/connectors/agent-build/clarify",
      headers: { cookie },
      payload: {
        name: "测试连接器",
        code: "test-conn-cap",
        round: 3,
      },
    });
    expect(connRes.statusCode).toBe(200);
    expect(connRes.json()).toEqual({ ready: true, questions: [] });
  });

  it("starts, reads, cancels, retries with updated clarifications, and attaches latestBuildJob on list", async () => {
    const { app, cookie } = await createTestServer();
    const modelRef = {
      providerId: "00000000-0000-0000-0000-0000000000aa",
      modelId: "mock-model",
    };

    const startRes = await app.inject({
      method: "POST",
      url: "/api/playbooks/agent-build/start",
      headers: { cookie },
      payload: {
        name: "日报整理",
        code: "daily-report",
        description: "整理日报格式",
        model: modelRef,
        clarifications: [
          {
            round: 1,
            questions: [{ id: "q1", question: "包含哪些板块？", type: "text" }],
            answers: [
              { questionId: "q1", question: "包含哪些板块？", skipped: true },
            ],
          },
        ],
      },
    });
    expect(startRes.statusCode).toBe(201);
    const started = startRes.json() as {
      playbook: { id: string };
      job: AgentBuildJobDetail;
    };
    expect(started.job.targetType).toBe("playbook");
    expect(started.job.targetId).toBe(started.playbook.id);

    // List endpoint attaches latestBuildJob
    const listRes = await app.inject({
      method: "GET",
      url: "/api/playbooks",
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    const listData = listRes.json() as PaginatedResult<PlaybookItem>;
    const matched = listData.items.find((x) => x.id === started.playbook.id);
    expect(matched?.latestBuildJob?.id).toBe(started.job.id);

    // Cancel job
    const cancelRes = await app.inject({
      method: "POST",
      url: `/api/agent-build-jobs/${started.job.id}/cancel`,
      headers: { cookie },
    });
    expect(cancelRes.statusCode).toBe(200);
    const cancelled = cancelRes.json() as AgentBuildJobDetail;
    expect(["cancelled", "failed"]).toContain(cancelled.status);

    // Retry with updated clarifications
    const updatedClarifications = [
      {
        round: 1,
        questions: [{ id: "q1", question: "包含哪些板块？", type: "text" }],
        answers: [
          {
            questionId: "q1",
            question: "包含哪些板块？",
            text: "今日完成、明日计划",
            skipped: false,
          },
        ],
      },
    ];
    const retryRes = await app.inject({
      method: "POST",
      url: `/api/agent-build-jobs/${started.job.id}/retry`,
      headers: { cookie },
      payload: { clarifications: updatedClarifications },
    });
    expect(retryRes.statusCode).toBe(200);
    const retried = retryRes.json() as AgentBuildJobDetail;
    expect(retried.id).not.toBe(started.job.id);
    expect(retried.clarifications).toEqual(updatedClarifications);
  });

  it("returns 404 for unknown job id", async () => {
    const { app, cookie } = await createTestServer();
    const res = await app.inject({
      method: "GET",
      url: "/api/agent-build-jobs/00000000-0000-0000-0000-000000000099",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(404);
  });
});
