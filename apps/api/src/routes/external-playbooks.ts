import { randomUUID } from "node:crypto";
import {
  type AppCredentialLogOutcome,
  type ConfirmPlaybookStageRequest,
  DEFAULT_RUNTIME_MAX_TIMEOUT_MS,
  type ExternalConnectorSummary,
  type ExternalCreateConnectorRequest,
  type ExternalCreatePlaybookRequest,
  type ExternalExecutionDetail,
  type ExternalExecutionItem,
  type ExternalModelOptionsResponse,
  type ExternalPlaybookDetail,
  type ExternalPlaybookDraft,
  type ExternalPlaybookSummary,
  type ExternalPublishPlaybookRequest,
  type ExternalSubmitExecutionRequest,
  type ExternalSubmitExecutionResponse,
  type ExternalTestPlaybookRequest,
  type ExternalTestPlaybookResponse,
  type ExternalUpdatePlaybookDraftRequest,
  type ExternalWhoamiResponse,
  MODEL_TYPES,
  type ModelType,
  PLAYBOOK_EXECUTION_SOURCES,
  PLAYBOOK_EXECUTION_STATUSES,
  type PaginatedResult,
  type PlaybookExecutionSource,
  type PlaybookExecutionStatus,
  type PlaybookGateStage,
} from "@pc/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppCredentialService } from "../app-credential/service.ts";
import type { ConnectorService } from "../connector/service.ts";
import { parseConnectorTypeFilter } from "../connector/validation.ts";
import { AppError } from "../errors.ts";
import {
  ExternalAuthGateway,
  type ExternalPrincipal,
} from "../external/auth.ts";
import type { ModelService } from "../model/service.ts";
import type { OAuthService } from "../oauth/service.ts";
import type { PlaybookService } from "../playbook/service.ts";

export interface ExternalPlaybookRoutesOptions {
  readonly appCredentialService?: AppCredentialService;
  readonly oauthService?: OAuthService;
  readonly playbookService: PlaybookService;
  readonly connectorService?: ConnectorService;
  readonly modelService?: ModelService;
  readonly maxTimeoutMs?: number;
}

const TRACE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const MIN_TIMEOUT_MS = 100;

function resolveIncomingTraceId(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (TRACE_ID_RE.test(trimmed)) return trimmed;
  }
  return randomUUID();
}

function parsePlaybookCode(raw: string): string {
  return raw.trim().slice(0, 64);
}

function allowedPlaybookIdsFor(
  principal: ExternalPrincipal,
): ReadonlySet<string> | undefined {
  return principal.kind === "app_credential"
    ? principal.allowedPlaybookIds
    : undefined;
}

function connectorAccessFilterFor(
  user: Extract<ExternalPrincipal, { kind: "oauth_user" }>,
):
  | { readonly userId: string; readonly roleIds: readonly string[] }
  | undefined {
  return user.isAdmin
    ? undefined
    : { userId: user.userId, roleIds: user.roleIds };
}

function executionReadAccessFor(principal: ExternalPrincipal) {
  return principal.kind === "app_credential"
    ? ({
        kind: "app_credential",
        credentialId: principal.credentialId,
      } as const)
    : ({
        kind: "oauth_user",
        actorUsername: principal.username,
        canReadAll: principal.permissions.includes("playbook_execution:read"),
      } as const);
}

export function registerExternalPlaybookRoutes(
  app: FastifyInstance,
  options: ExternalPlaybookRoutesOptions,
): void {
  const { playbookService, connectorService, modelService } = options;
  const maxTimeoutMs = options.maxTimeoutMs ?? DEFAULT_RUNTIME_MAX_TIMEOUT_MS;
  const gateway = new ExternalAuthGateway({
    appCredentialService: options.appCredentialService,
    oauthService: options.oauthService,
  });

  async function withExternalContext<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    playbookCode: string,
    handler: (ctx: {
      principal: ExternalPrincipal;
      traceId: string;
    }) => Promise<{ statusCode?: number; body: T; traceId?: string }>,
  ): Promise<T> {
    const startedAt = Date.now();
    const traceId = resolveIncomingTraceId(request.headers["x-trace-id"]);
    reply.header("x-trace-id", traceId);

    const principal = await gateway.authenticateBearer(
      request.headers.authorization,
    );
    const clientIp = (request.ip || "").slice(0, 64);
    const requestPath = (request.url.split("?")[0] ?? request.url).slice(
      0,
      512,
    );

    const logAudit = async (
      statusCode: number,
      outcome: AppCredentialLogOutcome,
      errorCode: string,
      resolvedTraceId = traceId,
    ) => {
      await gateway.recordAuditLog(principal, {
        method: request.method,
        path: requestPath,
        playbookCode,
        statusCode,
        outcome,
        errorCode,
        traceId: resolvedTraceId,
        ip: clientIp,
        durationMs: Math.max(0, Date.now() - startedAt),
      });
    };

    const rateDecision = await gateway.consumeRateLimit(principal);
    if (rateDecision) {
      reply.header("X-RateLimit-Limit", String(rateDecision.limit));
      reply.header("X-RateLimit-Remaining", String(rateDecision.remaining));
      if (!rateDecision.allowed) {
        reply.header("Retry-After", String(rateDecision.retryAfterSeconds));
        await logAudit(429, "rate_limited", "RATE_LIMITED");
        throw new AppError(429, "RATE_LIMITED", "请求过于频繁，请稍后再试");
      }
    }

    try {
      const result = await handler({ principal, traceId });
      const finalTraceId = result.traceId ?? traceId;
      const statusCode = result.statusCode ?? 200;
      reply.header("x-trace-id", finalTraceId);
      await logAudit(statusCode, "succeeded", "", finalTraceId);
      if (statusCode !== 200) {
        reply.status(statusCode);
      }
      return result.body;
    } catch (error) {
      if (error instanceof AppError) {
        const outcome: AppCredentialLogOutcome =
          error.statusCode === 403 ? "forbidden" : "failed";
        await logAudit(error.statusCode, outcome, error.code);
      } else {
        await logAudit(500, "failed", "INTERNAL_ERROR");
      }
      throw error;
    }
  }

  app.get(
    "/api/v1/whoami",
    async (request, reply): Promise<ExternalWhoamiResponse> => {
      return withExternalContext(request, reply, "", async ({ principal }) => ({
        body: gateway.toWhoamiResponse(principal),
      }));
    },
  );

  app.get<{
    Querystring: {
      keyword?: string;
      type?: string;
      page?: string;
      pageSize?: string;
    };
  }>(
    "/api/v1/connectors",
    async (
      request,
      reply,
    ): Promise<PaginatedResult<ExternalConnectorSummary>> => {
      return withExternalContext(request, reply, "", async ({ principal }) => {
        const user = gateway.requireOAuthUser(principal);
        gateway.requirePermission(user, "playbook:write");
        if (!connectorService) {
          throw new AppError(
            503,
            "CONNECTOR_SERVICE_UNAVAILABLE",
            "连接器服务不可用",
          );
        }
        const page = request.query.page
          ? Number(request.query.page)
          : undefined;
        const pageSize = request.query.pageSize
          ? Number(request.query.pageSize)
          : undefined;
        const result = await connectorService.listConnectors(user.tenantId, {
          keyword: request.query.keyword,
          type: parseConnectorTypeFilter(request.query.type),
          page,
          pageSize,
          accessFilter: connectorAccessFilterFor(user),
        });
        return {
          body: {
            ...result,
            items: result.items.map((item) => ({
              id: item.id,
              code: item.code,
              name: item.name,
              description: item.description,
              type: item.type,
              status: item.status,
              activeVersion: item.activeVersion,
              updatedAt: item.updatedAt,
            })),
          },
        };
      });
    },
  );

  app.post<{ Body: ExternalCreateConnectorRequest }>(
    "/api/v1/connectors",
    async (request, reply): Promise<ExternalConnectorSummary> => {
      const connectorCode = parsePlaybookCode(request.body?.code ?? "");
      return withExternalContext(
        request,
        reply,
        connectorCode,
        async ({ principal }) => {
          const user = gateway.requireOAuthUser(principal);
          gateway.requirePermission(user, "connector:write");
          if (!connectorService) {
            throw new AppError(
              503,
              "CONNECTOR_SERVICE_UNAVAILABLE",
              "连接器服务不可用",
            );
          }
          const created = await connectorService.createConnector(
            user.tenantId,
            user.username,
            request.body ?? {},
          );
          return {
            statusCode: 201,
            body: {
              id: created.id,
              code: created.code,
              name: created.name,
              description: created.description,
              type: created.type,
              status: created.status,
              activeVersion: created.activeVersion,
              updatedAt: created.updatedAt,
            },
          };
        },
      );
    },
  );

  app.get<{ Querystring: { modelType?: string } }>(
    "/api/v1/models",
    async (request, reply): Promise<ExternalModelOptionsResponse> => {
      return withExternalContext(request, reply, "", async ({ principal }) => {
        const user = gateway.requireOAuthUser(principal);
        gateway.requirePermission(user, "playbook:write");
        if (!modelService) {
          throw new AppError(
            503,
            "MODEL_SERVICE_UNAVAILABLE",
            "模型服务不可用",
          );
        }
        const rawType = request.query.modelType?.trim();
        let modelType: ModelType | undefined;
        if (rawType) {
          if (!MODEL_TYPES.includes(rawType as ModelType)) {
            throw new AppError(
              400,
              "INVALID_MODEL_TYPE",
              "非法的模型类型筛选值",
            );
          }
          modelType = rawType as ModelType;
        }
        const groups = await modelService.listModelOptions(user.tenantId, {
          modelType,
        });
        return { body: { groups } };
      });
    },
  );

  app.get<{
    Querystring: { keyword?: string; page?: string; pageSize?: string };
  }>(
    "/api/v1/playbooks",
    async (
      request,
      reply,
    ): Promise<PaginatedResult<ExternalPlaybookSummary>> => {
      return withExternalContext(request, reply, "", async ({ principal }) => {
        gateway.requirePermission(principal, "playbook:read");
        const page = request.query.page
          ? Number(request.query.page)
          : undefined;
        const pageSize = request.query.pageSize
          ? Number(request.query.pageSize)
          : undefined;
        const result = await playbookService.listExternalPublishedPlaybooks(
          principal.tenantId,
          {
            keyword: request.query.keyword,
            page,
            pageSize,
            allowedPlaybookIds: allowedPlaybookIdsFor(principal),
          },
        );
        return { body: result };
      });
    },
  );

  app.post<{ Body: ExternalCreatePlaybookRequest }>(
    "/api/v1/playbooks",
    async (request, reply): Promise<ExternalPlaybookDraft> => {
      const playbookCode = parsePlaybookCode(request.body?.code ?? "");
      return withExternalContext(
        request,
        reply,
        playbookCode,
        async ({ principal }) => {
          const user = gateway.requireOAuthUser(principal);
          gateway.requirePermission(user, "playbook:write");
          const created = await playbookService.createExternalPlaybook(
            user.tenantId,
            user.username,
            request.body ?? { code: "", name: "" },
          );
          return { statusCode: 201, body: created };
        },
      );
    },
  );

  app.get<{ Params: { code: string } }>(
    "/api/v1/playbooks/:code",
    async (request, reply): Promise<ExternalPlaybookDetail> => {
      const playbookCode = parsePlaybookCode(request.params.code);
      return withExternalContext(
        request,
        reply,
        playbookCode,
        async ({ principal }) => {
          gateway.requirePermission(principal, "playbook:read");
          const detail =
            await playbookService.getExternalPublishedPlaybookByCode(
              principal.tenantId,
              playbookCode,
              { allowedPlaybookIds: allowedPlaybookIdsFor(principal) },
            );
          return { body: detail };
        },
      );
    },
  );

  app.post<{
    Params: { code: string };
    Body: ExternalSubmitExecutionRequest;
  }>(
    "/api/v1/playbooks/:code/executions",
    async (request, reply): Promise<ExternalSubmitExecutionResponse> => {
      const playbookCode = parsePlaybookCode(request.params.code);
      return withExternalContext(
        request,
        reply,
        playbookCode,
        async ({ principal, traceId }) => {
          gateway.requirePermission(principal, "playbook:read");

          const body = request.body ?? {};
          if (body.version !== undefined) {
            if (
              typeof body.version !== "number" ||
              !Number.isInteger(body.version) ||
              body.version < 1
            ) {
              throw new AppError(
                400,
                "INVALID_VERSION",
                "version 必须为正整数",
              );
            }
          }

          if (body.timeoutMs !== undefined) {
            if (
              typeof body.timeoutMs !== "number" ||
              !Number.isInteger(body.timeoutMs) ||
              body.timeoutMs < MIN_TIMEOUT_MS ||
              body.timeoutMs > maxTimeoutMs
            ) {
              throw new AppError(
                400,
                "INVALID_TIMEOUT_MS",
                `timeoutMs 必须为 ${MIN_TIMEOUT_MS} 至 ${maxTimeoutMs} 的整数`,
              );
            }
          }

          const accepted = await playbookService.submitPublishedPlaybookByCode(
            principal.tenantId,
            playbookCode,
            {
              input: body.input,
              version: body.version,
              timeoutMs: body.timeoutMs,
              traceId,
              actorUsername: principal.actor,
              credentialId:
                principal.kind === "app_credential"
                  ? principal.credentialId
                  : null,
              allowedPlaybookIds: allowedPlaybookIdsFor(principal),
            },
          );
          return {
            statusCode: 202,
            body: accepted,
            traceId: accepted.traceId,
          };
        },
      );
    },
  );

  app.get<{
    Querystring: {
      playbookCode?: string;
      traceId?: string;
      status?: string;
      source?: string;
      keyword?: string;
      from?: string;
      to?: string;
      page?: string;
      pageSize?: string;
    };
  }>(
    "/api/v1/executions",
    async (request, reply): Promise<PaginatedResult<ExternalExecutionItem>> => {
      return withExternalContext(request, reply, "", async ({ principal }) => {
        gateway.requireAnyPermission(principal, [
          "playbook:read",
          "playbook_execution:read",
        ]);
        const status =
          request.query.status &&
          PLAYBOOK_EXECUTION_STATUSES.includes(
            request.query.status as PlaybookExecutionStatus,
          )
            ? (request.query.status as PlaybookExecutionStatus)
            : undefined;
        const source =
          request.query.source &&
          PLAYBOOK_EXECUTION_SOURCES.includes(
            request.query.source as PlaybookExecutionSource,
          )
            ? (request.query.source as PlaybookExecutionSource)
            : undefined;
        const page = request.query.page
          ? Number(request.query.page)
          : undefined;
        const pageSize = request.query.pageSize
          ? Number(request.query.pageSize)
          : undefined;

        const result = await playbookService.listExternalExecutions(
          principal.tenantId,
          {
            playbookCode: request.query.playbookCode,
            traceId: request.query.traceId,
            status,
            source,
            keyword: request.query.keyword,
            from: request.query.from,
            to: request.query.to,
            page,
            pageSize,
          },
          executionReadAccessFor(principal),
        );
        return { body: result };
      });
    },
  );

  app.get<{ Params: { code: string } }>(
    "/api/v1/playbooks/:code/draft",
    async (request, reply): Promise<ExternalPlaybookDraft> => {
      const playbookCode = parsePlaybookCode(request.params.code);
      return withExternalContext(
        request,
        reply,
        playbookCode,
        async ({ principal }) => {
          gateway.requireOAuthUser(principal);
          gateway.requirePermission(principal, "playbook:write");
          const draft = await playbookService.getExternalPlaybookDraftByCode(
            principal.tenantId,
            playbookCode,
          );
          return { body: draft };
        },
      );
    },
  );

  app.patch<{
    Params: { code: string };
    Body: ExternalUpdatePlaybookDraftRequest;
  }>(
    "/api/v1/playbooks/:code/draft",
    async (request, reply): Promise<ExternalPlaybookDraft> => {
      const playbookCode = parsePlaybookCode(request.params.code);
      return withExternalContext(
        request,
        reply,
        playbookCode,
        async ({ principal }) => {
          const user = gateway.requireOAuthUser(principal);
          gateway.requirePermission(user, "playbook:write");
          const draft = await playbookService.updateExternalPlaybookDraftByCode(
            user.tenantId,
            playbookCode,
            user.username,
            request.body ?? {},
            connectorAccessFilterFor(user),
          );
          return { body: draft };
        },
      );
    },
  );

  app.post<{
    Params: { code: string };
    Body: { stage?: string } & ConfirmPlaybookStageRequest;
  }>(
    "/api/v1/playbooks/:code/confirm",
    async (request, reply): Promise<ExternalPlaybookDraft> => {
      const playbookCode = parsePlaybookCode(request.params.code);
      return withExternalContext(
        request,
        reply,
        playbookCode,
        async ({ principal }) => {
          const user = gateway.requireOAuthUser(principal);
          gateway.requirePermission(user, "playbook:write");
          const rawStage = request.body?.stage;
          if (
            rawStage !== "requirements" &&
            rawStage !== "design" &&
            rawStage !== "develop"
          ) {
            throw new AppError(
              400,
              "INVALID_STAGE",
              "stage 参数仅支持 requirements、design 或 develop；test 阶段请调用 POST /test",
            );
          }
          const stage: Exclude<PlaybookGateStage, "test"> = rawStage;
          const draft =
            await playbookService.confirmExternalPlaybookStageByCode(
              user.tenantId,
              playbookCode,
              stage,
              user.username,
              request.body,
              connectorAccessFilterFor(user),
            );
          return { body: draft };
        },
      );
    },
  );

  app.post<{
    Params: { code: string };
    Body: ExternalTestPlaybookRequest;
  }>(
    "/api/v1/playbooks/:code/test",
    async (request, reply): Promise<ExternalTestPlaybookResponse> => {
      const playbookCode = parsePlaybookCode(request.params.code);
      return withExternalContext(
        request,
        reply,
        playbookCode,
        async ({ principal }) => {
          const user = gateway.requireOAuthUser(principal);
          gateway.requirePermission(user, "playbook:write");
          const body = request.body;
          const hasOverride =
            body &&
            (body.code !== undefined ||
              body.inputSchema !== undefined ||
              body.outputSchema !== undefined ||
              body.testCases !== undefined);
          const result = await playbookService.testExternalPlaybookByCode(
            user.tenantId,
            playbookCode,
            hasOverride ? body : undefined,
            user.username,
          );
          return { body: result };
        },
      );
    },
  );

  app.post<{
    Params: { code: string };
    Body: ExternalPublishPlaybookRequest;
  }>(
    "/api/v1/playbooks/:code/publish",
    async (request, reply): Promise<ExternalPlaybookDetail> => {
      const playbookCode = parsePlaybookCode(request.params.code);
      return withExternalContext(
        request,
        reply,
        playbookCode,
        async ({ principal }) => {
          const user = gateway.requireOAuthUser(principal);
          gateway.requirePermission(user, "playbook:write");
          const published = await playbookService.publishExternalPlaybookByCode(
            user.tenantId,
            playbookCode,
            user.username,
            request.body ?? {},
            connectorAccessFilterFor(user),
          );
          return { body: published };
        },
      );
    },
  );

  app.get<{ Params: { id: string } }>(
    "/api/v1/executions/:id",
    async (request, reply): Promise<ExternalExecutionDetail> => {
      return withExternalContext(request, reply, "", async ({ principal }) => {
        gateway.requireAnyPermission(principal, [
          "playbook:read",
          "playbook_execution:read",
        ]);
        const detail = await playbookService.getExternalExecution(
          principal.tenantId,
          request.params.id,
          executionReadAccessFor(principal),
        );
        return { body: detail };
      });
    },
  );

  app.post<{ Params: { id: string } }>(
    "/api/v1/executions/:id/cancel",
    async (request, reply): Promise<ExternalExecutionDetail> => {
      return withExternalContext(request, reply, "", async ({ principal }) => {
        gateway.requirePermission(principal, "playbook:read");
        const detail = await playbookService.cancelExternalExecution(
          principal.tenantId,
          request.params.id,
          principal.kind === "app_credential"
            ? {
                kind: "app_credential",
                credentialId: principal.credentialId,
              }
            : {
                kind: "oauth_user",
                actorUsername: principal.username,
                canCancelAll: principal.permissions.includes("playbook:write"),
              },
        );
        return { body: detail };
      });
    },
  );
}
