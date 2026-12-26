import {
  type AgentBuildClarifyRequest,
  type AgentBuildRetryRequest,
  type AgentBuildStartRequest,
  type AgentBuildTargetType,
  isSystemAdmin,
} from "@pc/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AgentBuildService } from "../agent-build/service.ts";
import { type AuthGuards, requireTenantId } from "../auth/guards.ts";
import { AppError } from "../errors.ts";

export interface AgentBuildRoutesOptions {
  readonly agentBuildService: AgentBuildService;
  readonly guards: AuthGuards;
}

const clarifyQuestionSchema = z.object({
  id: z.string().min(1).max(64),
  question: z.string().min(1).max(500),
  type: z.enum(["single", "multi", "text"]),
  options: z
    .array(
      z.object({
        value: z.string().min(1).max(128),
        label: z.string().min(1).max(256),
      }),
    )
    .max(12)
    .optional(),
  placeholder: z.string().max(256).optional(),
});

const clarifyAnswerSchema = z.object({
  questionId: z.string().min(1).max(64),
  question: z.string().min(1).max(500),
  selectedOptions: z.array(z.string().max(128)).max(12).optional(),
  text: z.string().max(2000).optional(),
  skipped: z.boolean().optional(),
});

const clarifyRoundSchema = z.object({
  round: z.number().int().min(1).max(10),
  questions: z.array(clarifyQuestionSchema).max(10),
  answers: z.array(clarifyAnswerSchema).max(10),
});

const modelRefSchema = z
  .object({
    providerId: z.string().min(1).max(128),
    modelId: z.string().min(1).max(128),
  })
  .nullable()
  .optional();

const clarifyBodySchema = z.object({
  name: z.string().min(1).max(128),
  code: z.string().min(1).max(64),
  description: z.string().max(500).optional(),
  history: z.array(clarifyRoundSchema).max(10).optional(),
  round: z.number().int().min(0).max(10),
  model: modelRefSchema,
});

const startBodySchema = z.object({
  name: z.string().min(1).max(128),
  code: z.string().min(1).max(64),
  description: z.string().max(500).optional(),
  iconUrl: z.string().max(512).nullable().optional(),
  icon: z
    .union([
      z.object({
        type: z.literal("emoji"),
        value: z.string().min(1).max(32),
        bg: z.string().min(1).max(32),
      }),
      z.object({
        type: z.literal("image"),
        key: z.string().min(1).max(512),
      }),
    ])
    .nullable()
    .optional(),
  clarifications: z.array(clarifyRoundSchema).max(10).optional(),
  model: modelRefSchema,
});

const retryBodySchema = z
  .object({
    clarifications: z.array(clarifyRoundSchema).max(10).optional(),
  })
  .optional();

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) {
    throw new AppError(400, "INVALID_REQUEST", "请求参数格式不正确");
  }
  return parsed.data;
}

function getConnectorAccessFilter(request: FastifyRequest) {
  const user = request.authUser;
  if (!user) return undefined;
  const canReadAll =
    isSystemAdmin(user.username) ||
    user.permissions.includes("connector:read") ||
    user.permissions.includes("connector:write");
  if (canReadAll) return undefined;
  return {
    userId: user.id,
    roleIds: user.roles.map((r) => r.id),
  };
}

function assertJobPermission(
  request: FastifyRequest,
  targetType: AgentBuildTargetType,
  access: "read" | "write",
  message: string,
): void {
  const user = request.authUser;
  if (!user) {
    throw new AppError(401, "UNAUTHORIZED", "未登录");
  }
  if (isSystemAdmin(user.username)) return;
  const needed =
    targetType === "playbook"
      ? access === "read"
        ? "playbook:read"
        : "playbook:write"
      : access === "read"
        ? "connector:read"
        : "connector:write";
  if (!user.permissions.includes(needed)) {
    throw new AppError(403, "FORBIDDEN", message);
  }
}

export function registerAgentBuildRoutes(
  app: FastifyInstance,
  { agentBuildService, guards }: AgentBuildRoutesOptions,
): void {
  app.post<{ Body: AgentBuildClarifyRequest }>(
    "/api/playbooks/agent-build/clarify",
    { preHandler: guards.requirePermission("playbook:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      const body = parseBody(clarifyBodySchema, request.body);
      return agentBuildService.clarifyPlaybook(
        tenantId,
        body,
        getConnectorAccessFilter(request),
      );
    },
  );

  app.post<{ Body: AgentBuildStartRequest }>(
    "/api/playbooks/agent-build/start",
    {
      preHandler: guards.requirePermission("playbook:write"),
      config: {
        audit: {
          action: "playbook.agent_build.start",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const body = parseBody(startBodySchema, request.body);
      const result = await agentBuildService.startPlaybookBuild(
        tenantId,
        username,
        body,
        getConnectorAccessFilter(request),
      );
      return reply.status(201).send(result);
    },
  );

  app.post<{ Body: AgentBuildClarifyRequest }>(
    "/api/connectors/agent-build/clarify",
    { preHandler: guards.requirePermission("connector:write") },
    async (request) => {
      const tenantId = requireTenantId(request);
      const body = parseBody(clarifyBodySchema, request.body);
      return agentBuildService.clarifyConnector(tenantId, body);
    },
  );

  app.post<{ Body: AgentBuildStartRequest }>(
    "/api/connectors/agent-build/start",
    {
      preHandler: guards.requirePermission("connector:write"),
      config: {
        audit: {
          action: "connector.agent_build.start",
          saveRequest: false,
          saveResponse: false,
        },
      },
    },
    async (request, reply) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const body = parseBody(startBodySchema, request.body);
      const result = await agentBuildService.startConnectorBuild(
        tenantId,
        username,
        body,
      );
      return reply.status(201).send(result);
    },
  );

  app.get<{ Params: { jobId: string } }>(
    "/api/agent-build-jobs/:jobId",
    {
      preHandler: guards.requireAnyPermission([
        "playbook:read",
        "connector:read",
      ]),
    },
    async (request) => {
      const tenantId = requireTenantId(request);
      const job = await agentBuildService.getJob(
        tenantId,
        request.params.jobId,
      );
      assertJobPermission(
        request,
        job.targetType,
        "read",
        "无权查看该构建任务",
      );
      return job;
    },
  );

  app.post<{ Params: { jobId: string } }>(
    "/api/agent-build-jobs/:jobId/cancel",
    {
      preHandler: guards.requireAnyPermission([
        "playbook:write",
        "connector:write",
      ]),
    },
    async (request) => {
      const tenantId = requireTenantId(request);
      const existing = await agentBuildService.getJob(
        tenantId,
        request.params.jobId,
      );
      assertJobPermission(
        request,
        existing.targetType,
        "write",
        "无权取消该构建任务",
      );
      return agentBuildService.cancelJob(tenantId, request.params.jobId);
    },
  );

  app.post<{ Params: { jobId: string }; Body: AgentBuildRetryRequest }>(
    "/api/agent-build-jobs/:jobId/retry",
    {
      preHandler: guards.requireAnyPermission([
        "playbook:write",
        "connector:write",
      ]),
    },
    async (request) => {
      const tenantId = requireTenantId(request);
      const username = request.authUser?.username ?? "unknown";
      const existing = await agentBuildService.getJob(
        tenantId,
        request.params.jobId,
      );
      assertJobPermission(
        request,
        existing.targetType,
        "write",
        "无权重试该构建任务",
      );
      const body = parseBody(retryBodySchema, request.body);
      return agentBuildService.retryJob(
        tenantId,
        username,
        request.params.jobId,
        body,
        getConnectorAccessFilter(request),
      );
    },
  );
}
