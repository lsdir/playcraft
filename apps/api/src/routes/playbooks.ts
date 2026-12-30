import {
  type CreatePlaybookRequest,
  type ModelRef,
  type PaginatedResult,
  type PlaybookAiMention,
  type PlaybookAiMessageItem,
  type PlaybookAiScope,
  type PlaybookDetail,
  type PlaybookItem,
  type PlaybookTestCase,
  type PublishPlaybookRequest,
  type StaticCheckResult,
  type UpdatePlaybookDraftRequest,
  isSystemAdmin,
} from "@pc/shared";
import type { FastifyInstance } from "fastify";
import type { AgentBuildService } from "../agent-build/service.ts";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import { AppError } from "../errors.ts";
import { extractStreamErrorMessage } from "../playbook/ai-assistant-helpers.ts";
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

  // Stage C: run static check + execute all test cases via PlaybookRunner
  app.post<{
    Params: { id: string };
    Body: {
      sourceCode?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      testCases?: PlaybookTestCase[];
    };
  }>(
    "/api/playbooks/:id/verify",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      return playbookService.verifyDraft(
        tenantId,
        request.params.id,
        request.body,
      );
    },
  );

  // Stage B: static check + Ajv schema validation
  app.post<{
    Params: { id: string };
    Body: {
      sourceCode?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      testCases?: PlaybookTestCase[];
    };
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

  // Stage B: AI conversation history (multi-turn, scoped to sop | code)
  app.get<{ Params: { id: string }; Querystring: { scope?: string } }>(
    "/api/playbooks/:id/ai/messages",
    { preHandler: guards.requirePermission("playbook:read") },
    async (request): Promise<{ items: PlaybookAiMessageItem[] }> => {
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

  // Stage B: streaming AI assistant endpoints (SSE + Tool Calling)
  app.post<{
    Params: { id: string };
    Body: {
      sop?: string;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
      mentions?: PlaybookAiMention[];
    };
  }>(
    "/api/playbooks/:id/ai/sop/stream",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const abortController = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableEnded) {
          abortController.abort();
        }
      };
      request.raw.on("close", onClose);

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const writeEvent = (event: string, data: unknown) => {
        if (!reply.raw.writableEnded) {
          reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };

      try {
        const user = request.authUser;
        const connectorAccessFilter =
          user !== undefined &&
          !isSystemAdmin(user.username) &&
          !user.permissions.includes("connector:write")
            ? {
                userId: user.id,
                roleIds: user.roles.map((r) => r.id),
              }
            : undefined;
        const result = await playbookService.aiSopStream(
          tenantId,
          request.params.id,
          username,
          {
            ...request.body,
            ...(connectorAccessFilter ? { connectorAccessFilter } : {}),
            abortSignal: abortController.signal,
          },
          {
            onStatus: (status) => writeEvent("status", { status }),
            onTextDelta: (delta) => writeEvent("delta", { delta }),
            onDocumentUpdate: (doc) => writeEvent("document", doc),
            onCompacted: () => writeEvent("compacted", {}),
          },
        );
        if (!abortController.signal.aborted) {
          writeEvent("done", {
            replyText: result.replyText,
            hasDocumentUpdate: Boolean(result.updatedDocument),
            model: result.model,
            metadata: result.metadata,
          });
        }
      } catch (error) {
        if (!abortController.signal.aborted) {
          const message =
            error instanceof AppError
              ? error.message
              : extractStreamErrorMessage(error);
          const code =
            error instanceof AppError ? error.code : "INTERNAL_ERROR";
          writeEvent("error", { code, message });
        }
      } finally {
        request.raw.off("close", onClose);
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    },
  );

  app.post<{
    Params: { id: string };
    Body: {
      code?: string;
      sop?: string;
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
    "/api/playbooks/:id/ai/code/stream",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const abortController = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableEnded) {
          abortController.abort();
        }
      };
      request.raw.on("close", onClose);

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const writeEvent = (event: string, data: unknown) => {
        if (!reply.raw.writableEnded) {
          reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };

      try {
        const user = request.authUser;
        const connectorAccessFilter =
          user !== undefined &&
          !isSystemAdmin(user.username) &&
          !user.permissions.includes("connector:write")
            ? {
                userId: user.id,
                roleIds: user.roles.map((r) => r.id),
              }
            : undefined;
        const result = await playbookService.aiCodeStream(
          tenantId,
          request.params.id,
          username,
          {
            ...request.body,
            ...(connectorAccessFilter ? { connectorAccessFilter } : {}),
            abortSignal: abortController.signal,
          },
          {
            onStatus: (status) => writeEvent("status", { status }),
            onTextDelta: (delta) => writeEvent("delta", { delta }),
            onDocumentUpdate: (doc) => writeEvent("document", doc),
            onCompacted: () => writeEvent("compacted", {}),
          },
        );
        if (!abortController.signal.aborted) {
          writeEvent("done", {
            replyText: result.replyText,
            hasDocumentUpdate: Boolean(result.updatedDocument),
            model: result.model,
            metadata: result.metadata,
          });
        }
      } catch (error) {
        if (!abortController.signal.aborted) {
          const message =
            error instanceof AppError
              ? error.message
              : extractStreamErrorMessage(error);
          const code =
            error instanceof AppError ? error.code : "INTERNAL_ERROR";
          writeEvent("error", { code, message });
        }
      } finally {
        request.raw.off("close", onClose);
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    },
  );

  app.post<{
    Params: { id: string };
    Body: {
      sop?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      instruction: string;
      model?: ModelRef | null;
      mentions?: PlaybookAiMention[];
    };
  }>(
    "/api/playbooks/:id/ai/schema/stream",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const abortController = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableEnded) {
          abortController.abort();
        }
      };
      request.raw.on("close", onClose);

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const writeEvent = (event: string, data: unknown) => {
        if (!reply.raw.writableEnded) {
          reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };

      try {
        const user = request.authUser;
        const connectorAccessFilter =
          user !== undefined &&
          !isSystemAdmin(user.username) &&
          !user.permissions.includes("connector:write")
            ? {
                userId: user.id,
                roleIds: user.roles.map((r) => r.id),
              }
            : undefined;
        const result = await playbookService.aiSchemaStream(
          tenantId,
          request.params.id,
          username,
          {
            ...request.body,
            ...(connectorAccessFilter ? { connectorAccessFilter } : {}),
            abortSignal: abortController.signal,
          },
          {
            onStatus: (status) => writeEvent("status", { status }),
            onTextDelta: (delta) => writeEvent("delta", { delta }),
            onDocumentUpdate: (doc) => writeEvent("document", doc),
            onCompacted: () => writeEvent("compacted", {}),
          },
        );
        if (!abortController.signal.aborted) {
          writeEvent("done", {
            replyText: result.replyText,
            hasDocumentUpdate: Boolean(result.updatedDocument),
            model: result.model,
            metadata: result.metadata,
          });
        }
      } catch (error) {
        if (!abortController.signal.aborted) {
          const message =
            error instanceof AppError
              ? error.message
              : extractStreamErrorMessage(error);
          const code =
            error instanceof AppError ? error.code : "INTERNAL_ERROR";
          writeEvent("error", { code, message });
        }
      } finally {
        request.raw.off("close", onClose);
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    },
  );

  app.post<{
    Params: { id: string };
    Body: {
      sop?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      testCases?: PlaybookTestCase[];
      instruction: string;
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/ai/tests/stream",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const abortController = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableEnded) {
          abortController.abort();
        }
      };
      request.raw.on("close", onClose);

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const writeEvent = (event: string, data: unknown) => {
        if (!reply.raw.writableEnded) {
          reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        }
      };

      try {
        const result = await playbookService.aiTestsStream(
          tenantId,
          request.params.id,
          username,
          { ...request.body, abortSignal: abortController.signal },
          {
            onStatus: (status) => writeEvent("status", { status }),
            onTextDelta: (delta) => writeEvent("delta", { delta }),
            onDocumentUpdate: (doc) => writeEvent("document", doc),
            onCompacted: () => writeEvent("compacted", {}),
          },
        );
        if (!abortController.signal.aborted) {
          writeEvent("done", {
            replyText: result.replyText,
            hasDocumentUpdate: Boolean(result.updatedDocument),
            model: result.model,
            metadata: result.metadata,
          });
        }
      } catch (error) {
        if (!abortController.signal.aborted) {
          const message =
            error instanceof AppError
              ? error.message
              : extractStreamErrorMessage(error);
          const code =
            error instanceof AppError ? error.code : "INTERNAL_ERROR";
          writeEvent("error", { code, message });
        }
      } finally {
        request.raw.off("close", onClose);
        if (!reply.raw.writableEnded) {
          reply.raw.end();
        }
      }
    },
  );

  // Stage B: AI assistant endpoints powered by Vercel AI SDK + ModelService
  app.post<{
    Params: { id: string };
    Body: {
      mode: "draft" | "refine";
      sop?: string;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/ai/sop",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      return playbookService.aiSop(
        tenantId,
        request.params.id,
        username,
        request.body,
      );
    },
  );

  app.post<{
    Params: { id: string };
    Body: { sop?: string; model?: ModelRef | null };
  }>(
    "/api/playbooks/:id/ai/schema",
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
      sop?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/ai/tests",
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
      sop?: string;
      inputSchema?: Record<string, unknown>;
      outputSchema?: Record<string, unknown>;
      instruction: string;
      selectedText?: string;
      startLine?: number;
      endLine?: number;
      model?: ModelRef | null;
    };
  }>(
    "/api/playbooks/:id/ai/code",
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

  // Stage B: 6-step admission gate generation with SSE progress streaming
  app.post<{
    Params: { id: string };
    Body: {
      sop?: string;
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

      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });

      const writeEvent = (event: string, data: unknown) => {
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const playbook = await playbookService.generateWithGate(
          tenantId,
          request.params.id,
          username,
          request.body ?? {},
          (steps) => writeEvent("progress", { steps }),
          (delta) => writeEvent("assistant_delta", { delta }),
        );
        writeEvent("done", { playbook });
      } catch (error) {
        const message =
          error instanceof AppError
            ? error.message
            : extractStreamErrorMessage(error);
        const code = error instanceof AppError ? error.code : "INTERNAL_ERROR";
        writeEvent("error", { code, message });
      } finally {
        reply.raw.end();
      }
    },
  );
}

function parseAiScope(raw: string | undefined): PlaybookAiScope {
  if (raw === "sop" || raw === "schema" || raw === "tests" || raw === "code") {
    return raw;
  }
  throw new AppError(
    400,
    "INVALID_AI_SCOPE",
    "scope 参数仅支持 sop、schema、tests 或 code",
  );
}
