import {
  type AgentMessageItem,
  type ConfirmPlaybookStageRequest,
  type CreatePlaybookRequest,
  type ModelRef,
  type PaginatedResult,
  type PlaybookAiMention,
  type PlaybookAiScope,
  type PlaybookDetail,
  type PlaybookGateStage,
  type PlaybookItem,
  type PlaybookTestCase,
  type PublishPlaybookRequest,
  type RunPlaybookTestRequest,
  type StaticCheckResult,
  type UpdatePlaybookDraftRequest,
  isSystemAdmin,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import type { AgentBuildService } from "../agent-build/service.ts";
import {
  type AuthGuards,
  requireTenantId,
  resolveConnectorAccessFilter,
} from "../auth/guards.ts";
import { AppError } from "../errors.ts";
import { runSseStream } from "../http/sse.ts";
import type { PlaybookService } from "../playbook/service.ts";
import { parseStatusFilter } from "../playbook/validation.ts";

export interface PlaybookRoutesOptions {
  readonly playbookService: PlaybookService;
  readonly agentBuildService?: AgentBuildService;
  readonly guards: AuthGuards;
}

export function registerPlaybookRoutes(
  app: FastifyInstance,
  options: PlaybookRoutesOptions,
): void {
  const { playbookService, agentBuildService, guards } = options;

  app.get<{
    Querystring: {
      keyword?: string;
      status?: string;
      page?: string;
      pageSize?: string;
    };
  }>(
    "/api/playbooks",
    { preHandler: guards.requirePermission("playbook:read") },
    async (request): Promise<PaginatedResult<PlaybookItem>> => {
      const tenantId = requireTenantId(request);
      const { keyword, status, page, pageSize } = request.query;
      const result = await playbookService.listPlaybooks(tenantId, {
        keyword,
        status: parseStatusFilter(status),
        page: page ? Number(page) : undefined,
        pageSize: pageSize ? Number(pageSize) : undefined,
      });
      if (!agentBuildService) return result;
      return {
        ...result,
        items: await agentBuildService.attachLatestPlaybookJobs(
          tenantId,
          result.items,
        ),
      };
    },
  );

  app.post<{ Body: CreatePlaybookRequest }>(
    "/api/playbooks",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.create",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<PlaybookDetail> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const created = await playbookService.createPlaybook(
        tenantId,
        username,
        request.body ?? ({} as CreatePlaybookRequest),
      );
      return reply.status(201).send(created);
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/playbooks/:id",
    { preHandler: guards.requirePermission("playbook:read") },
    async (request): Promise<PlaybookDetail> => {
      const tenantId = requireTenantId(request);
      return playbookService.getPlaybookDetail(tenantId, request.params.id);
    },
  );

  app.patch<{ Params: { id: string }; Body: UpdatePlaybookDraftRequest }>(
    "/api/playbooks/:id/draft",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.update_draft",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<PlaybookDetail> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      return playbookService.updateDraft(
        tenantId,
        request.params.id,
        username,
        request.body ?? {},
        resolveConnectorAccessFilter(request.authUser),
      );
    },
  );

  app.post<{ Params: { id: string }; Body: PublishPlaybookRequest }>(
    "/api/playbooks/:id/publish",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.publish",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<PlaybookDetail> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      return playbookService.publishPlaybook(
        tenantId,
        request.params.id,
        username,
        request.body ?? {},
        resolveConnectorAccessFilter(request.authUser),
      );
    },
  );

  app.post<{ Params: { id: string; versionId: string } }>(
    "/api/playbooks/:id/versions/:versionId/rollback",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.rollback",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<PlaybookDetail> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      return playbookService.rollbackVersion(
        tenantId,
        request.params.id,
        request.params.versionId,
        username,
      );
    },
  );

  app.post<{ Params: { id: string; versionId: string } }>(
    "/api/playbooks/:id/versions/:versionId/restore",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.restore_draft",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<PlaybookDetail> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      return playbookService.restoreVersionToDraft(
        tenantId,
        request.params.id,
        request.params.versionId,
        username,
      );
    },
  );

  app.post<{ Params: { id: string }; Body: { status?: string } }>(
    "/api/playbooks/:id/status",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.toggle_status",
          saveRequest: true,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<PlaybookDetail> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const status = request.body?.status;
      if (status !== "published" && status !== "disabled") {
        throw new AppError(
          400,
          "INVALID_PLAYBOOK_STATUS",
          "仅支持切换为 published 或 disabled",
        );
      }
      return playbookService.toggleStatus(
        tenantId,
        request.params.id,
        status,
        username,
      );
    },
  );

  app.delete<{ Params: { id: string } }>(
    "/api/playbooks/:id",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.delete",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply): Promise<void> => {
      const tenantId = requireTenantId(request);
      await playbookService.deletePlaybook(tenantId, request.params.id);
      return reply.status(204).send();
    },
  );

  // Runtime health check (for control plane / k8s probes)
  app.get(
    "/api/playbooks/runtime/health",
    { preHandler: guards.requirePermission("playbook:read") },
    async () => playbookService.runtimeHealth(),
  );

  // Async playbook invocation: persists `created`, enqueues (`pending`), returns 202
  app.post<{
    Params: { id: string };
    Body: {
      input?: Record<string, unknown>;
      versionId?: string;
      useDraft?: boolean;
      timeoutMs?: number;
    };
  }>(
    "/api/playbooks/:id/invoke",
    {
      preHandler: guards.requirePermission("playbook:read"),
      config: {
        audit: {
          action: "playbook.invoke",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      if (request.body?.useDraft) {
        const user = request.authUser;
        const canWrite =
          user !== undefined &&
          (isSystemAdmin(user.username) ||
            user.permissions.includes("playbook:write"));
        if (!canWrite) {
          throw new AppError(403, "FORBIDDEN", "执行草稿代码需要剧本写权限");
        }
      }
      const rawTraceHeader = request.headers["x-trace-id"];
      const incomingTraceId =
        typeof rawTraceHeader === "string" ? rawTraceHeader : undefined;
      const accepted = await playbookService.submitPlaybookInvocation(
        tenantId,
        request.params.id,
        {
          input: request.body?.input,
          versionId: request.body?.versionId,
          useDraft: request.body?.useDraft,
          timeoutMs: request.body?.timeoutMs,
          traceId: incomingTraceId,
          parentExecutionId: undefined,
          actorUsername: request.authUser?.username ?? "",
          source: "test_run",
        },
      );
      if (accepted.traceId) {
        reply.header("x-trace-id", accepted.traceId);
      }
      return reply.status(202).send(accepted);
    },
  );

  // Query status and result of a specific playbook execution
  app.get<{
    Params: { id: string; executionId: string };
  }>(
    "/api/playbooks/:id/executions/:executionId",
    { preHandler: guards.requirePermission("playbook:read") },
    async (request) => {
      const tenantId = requireTenantId(request);
      const user = request.authUser;
      const canReadAll = Boolean(
        user &&
          (isSystemAdmin(user.username) ||
            user.permissions.includes("playbook_execution:read")),
      );
      return playbookService.getPlaybookExecution(
        tenantId,
        request.params.id,
        request.params.executionId,
        {
          actorUsername: user?.username ?? "",
          canReadAll,
        },
      );
    },
  );

  // Cancel a pending or in-flight playbook execution
  app.post<{
    Params: { id: string; executionId: string };
  }>(
    "/api/playbooks/:id/executions/:executionId/cancel",
    {
      preHandler: guards.requirePermission("playbook:read"),
      config: {
        audit: {
          action: "playbook.execution.cancel",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request) => {
      const tenantId = requireTenantId(request);
      const user = request.authUser;
      const canCancelAll = Boolean(
        user &&
          (isSystemAdmin(user.username) ||
            user.permissions.includes("playbook:write")),
      );
      return playbookService.cancelExecution(
        tenantId,
        request.params.executionId,
        {
          playbookId: request.params.id,
          actorUsername: user?.username ?? "",
          canCancelAll,
        },
      );
    },
  );

  app.post<{
    Params: { id: string; stage: string };
    Body: ConfirmPlaybookStageRequest;
  }>(
    "/api/playbooks/:id/stages/:stage/confirm",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.confirm_stage",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request): Promise<PlaybookDetail> => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const stage = parseConfirmStage(request.params.stage);
      return playbookService.confirmStage(
        tenantId,
        request.params.id,
        stage,
        username,
        request.body ?? {},
        resolveConnectorAccessFilter(request.authUser),
      );
    },
  );

  // Run static check + execute all test cases via PlaybookRunner (0 cases = compile-only pass)
  app.post<{
    Params: { id: string };
    Body: RunPlaybookTestRequest;
  }>(
    "/api/playbooks/:id/test",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      return playbookService.testDraft(
        tenantId,
        request.params.id,
        request.body,
        username,
      );
    },
  );

  // Static check + Ajv schema validation
  app.post<{
    Params: { id: string };
    Body: RunPlaybookTestRequest;
  }>(
    "/api/playbooks/:id/check",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request): Promise<StaticCheckResult> => {
      const tenantId = requireTenantId(request);
      return playbookService.checkDraft(
        tenantId,
        request.params.id,
        request.body,
      );
    },
  );

  // AI conversation history (multi-turn, scoped to requirements | design | develop | test)
  app.get<{ Params: { id: string }; Querystring: { scope?: string } }>(
    "/api/playbooks/:id/ai/messages",
    { preHandler: guards.requirePermission("playbook:read") },
    async (request): Promise<{ items: AgentMessageItem[] }> => {
      const tenantId = requireTenantId(request);
      const scope = parseAiScope(request.query.scope);
      const items = await playbookService.listAiMessages(
        tenantId,
        request.params.id,
        scope,
      );
      return { items };
    },
  );

  app.delete<{ Params: { id: string }; Querystring: { scope?: string } }>(
    "/api/playbooks/:id/ai/messages",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply): Promise<void> => {
      const tenantId = requireTenantId(request);
      const scope = parseAiScope(request.query.scope);
      await playbookService.clearAiMessages(tenantId, request.params.id, scope);
      return reply.status(204).send();
    },
  );

  // Streaming AI assistant endpoints (SSE + Tool Calling)
  app.post<{
    Params: { id: string };
    Body: {
      requirements?: string;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
      mentions?: PlaybookAiMention[];
    };
  }>(
    "/api/playbooks/:id/ai/requirements/stream",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const connectorAccessFilter = resolveConnectorAccessFilter(
        request.authUser,
      );
      await runSseStream(request, reply, async ({ signal, writeEvent }) => {
        const result = await playbookService.aiRequirementsStream(
          tenantId,
          request.params.id,
          username,
          {
            ...request.body,
            ...(connectorAccessFilter ? { connectorAccessFilter } : {}),
            abortSignal: signal,
          },
          {
            onStatus: (status) => writeEvent("status", { status }),
            onTextDelta: (delta) => writeEvent("delta", { delta }),
            onDocumentUpdate: (doc) => writeEvent("document", doc),
            onCompacted: () => writeEvent("compacted", {}),
          },
        );
        if (!signal.aborted) {
          writeEvent("done", {
            replyText: result.replyText,
            hasDocumentUpdate: Boolean(result.updatedDocument),
            model: result.model,
            metadata: result.metadata,
          });
        }
      });
    },
  );

  app.post<{
    Params: { id: string };
    Body: {
      code?: string;
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
      mentions?: PlaybookAiMention[];
    };
  }>(
    "/api/playbooks/:id/ai/develop/stream",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const connectorAccessFilter = resolveConnectorAccessFilter(
        request.authUser,
      );
      await runSseStream(request, reply, async ({ signal, writeEvent }) => {
        const result = await playbookService.aiDevelopStream(
          tenantId,
          request.params.id,
          username,
          {
            ...request.body,
            ...(connectorAccessFilter ? { connectorAccessFilter } : {}),
            abortSignal: signal,
          },
          {
            onStatus: (status) => writeEvent("status", { status }),
            onTextDelta: (delta) => writeEvent("delta", { delta }),
            onDocumentUpdate: (doc) => writeEvent("document", doc),
            onCompacted: () => writeEvent("compacted", {}),
          },
        );
        if (!signal.aborted) {
          writeEvent("done", {
            replyText: result.replyText,
            hasDocumentUpdate: Boolean(result.updatedDocument),
            model: result.model,
            metadata: result.metadata,
          });
        }
      });
    },
  );

  app.post<{
    Params: { id: string };
    Body: {
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      instruction: string;
      model?: ModelRef | null;
      mentions?: PlaybookAiMention[];
    };
  }>(
    "/api/playbooks/:id/ai/design/stream",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const connectorAccessFilter = resolveConnectorAccessFilter(
        request.authUser,
      );
      await runSseStream(request, reply, async ({ signal, writeEvent }) => {
        const result = await playbookService.aiDesignStream(
          tenantId,
          request.params.id,
          username,
          {
            ...request.body,
            ...(connectorAccessFilter ? { connectorAccessFilter } : {}),
            abortSignal: signal,
          },
          {
            onStatus: (status) => writeEvent("status", { status }),
            onTextDelta: (delta) => writeEvent("delta", { delta }),
            onDocumentUpdate: (doc) => writeEvent("document", doc),
            onCompacted: () => writeEvent("compacted", {}),
          },
        );
        if (!signal.aborted) {
          writeEvent("done", {
            replyText: result.replyText,
            hasDocumentUpdate: Boolean(result.updatedDocument),
            model: result.model,
            metadata: result.metadata,
          });
        }
      });
    },
  );

  app.post<{
    Params: { id: string };
    Body: {
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      testCases?: PlaybookTestCase[];
      instruction: string;
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/ai/test/stream",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      await runSseStream(request, reply, async ({ signal, writeEvent }) => {
        const result = await playbookService.aiTestStream(
          tenantId,
          request.params.id,
          username,
          { ...request.body, abortSignal: signal },
          {
            onStatus: (status) => writeEvent("status", { status }),
            onTextDelta: (delta) => writeEvent("delta", { delta }),
            onDocumentUpdate: (doc) => writeEvent("document", doc),
            onCompacted: () => writeEvent("compacted", {}),
          },
        );
        if (!signal.aborted) {
          writeEvent("done", {
            replyText: result.replyText,
            hasDocumentUpdate: Boolean(result.updatedDocument),
            model: result.model,
            metadata: result.metadata,
          });
        }
      });
    },
  );

  // Non-streaming AI assistant endpoints powered by Vercel AI SDK + ModelService
  app.post<{
    Params: { id: string };
    Body: {
      mode: "draft" | "refine";
      requirements?: string;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/ai/requirements",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      return playbookService.aiRequirements(
        tenantId,
        request.params.id,
        username,
        request.body,
      );
    },
  );

  app.post<{
    Params: { id: string };
    Body: { requirements?: string; model?: ModelRef | null };
  }>(
    "/api/playbooks/:id/ai/diagram/generate",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      return playbookService.aiGenerateDiagram(
        tenantId,
        request.params.id,
        request.body ?? {},
      );
    },
  );

  app.post<{
    Params: { id: string };
    Body: { requirements?: string; model?: ModelRef | null };
  }>(
    "/api/playbooks/:id/ai/design/generate",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      return playbookService.aiGenerateDesign(
        tenantId,
        request.params.id,
        request.body ?? {},
      );
    },
  );

  app.post<{
    Params: { id: string };
    Body: { requirements?: string; model?: ModelRef | null };
  }>(
    "/api/playbooks/:id/ai/design",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      return playbookService.aiExtractSchemas(
        tenantId,
        request.params.id,
        request.body ?? {},
      );
    },
  );

  app.post<{
    Params: { id: string };
    Body: {
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/ai/test",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      return playbookService.aiGenerateTests(
        tenantId,
        request.params.id,
        request.body ?? {},
      );
    },
  );

  app.post<{
    Params: { id: string };
    Body: {
      code?: string;
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/ai/develop",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      return playbookService.aiRefineCode(
        tenantId,
        request.params.id,
        username,
        request.body,
      );
    },
  );

  // 6-step admission gate generation with SSE progress streaming
  app.post<{
    Params: { id: string };
    Body: {
      requirements?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      testCases?: PlaybookTestCase[];
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/generate",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.generate",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      await runSseStream(request, reply, async ({ signal, writeEvent }) => {
        const playbook = await playbookService.generateWithGate(
          tenantId,
          request.params.id,
          username,
          request.body ?? {},
          (steps) => writeEvent("progress", { steps }),
          (delta) => writeEvent("assistant_delta", { delta }),
        );
        if (!signal.aborted) {
          writeEvent("done", { playbook });
        }
      });
    },
  );
}

function parseAiScope(raw: string | undefined): PlaybookAiScope {
  if (
    raw === "requirements" ||
    raw === "design" ||
    raw === "develop" ||
    raw === "test"
  ) {
    return raw;
  }
  throw new AppError(
    400,
    "INVALID_AI_SCOPE",
    "scope 参数仅支持 requirements、design、develop 或 test",
  );
}

function parseConfirmStage(
  raw: string | undefined,
): Exclude<PlaybookGateStage, "test"> {
  if (raw === "requirements" || raw === "design" || raw === "develop") {
    return raw;
  }
  throw new AppError(
    400,
    "INVALID_STAGE",
    "stage 参数仅支持 requirements、design 或 develop；test 阶段请调用 POST /test",
  );
}
